//! Records a part of a display to an MP4 file with what Windows has built in:
//! Graphics Capture for the frames and Media Foundation for the H.264 video.
//! Frames stay on the graphics card all the way.

use std::{
    mem::ManuallyDrop,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    thread::sleep,
    time::{Duration, Instant},
};

use image::RgbaImage;
use windows::{
    core::{factory, Error, Interface, Result, HSTRING},
    Graphics::{
        Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession},
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
    },
    Win32::{
        Foundation::{E_FAIL, HMODULE, POINT, SIZE},
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_HARDWARE,
            Direct3D11::{
                D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Multithread,
                ID3D11Texture2D, ID3D11VideoContext1, ID3D11VideoDevice, ID3D11VideoProcessor,
                ID3D11VideoProcessorEnumerator, ID3D11VideoProcessorInputView,
                D3D11_BIND_RENDER_TARGET, D3D11_BOX, D3D11_CPU_ACCESS_READ,
                D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
                D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEX2D_VPIV,
                D3D11_TEX2D_VPOV, D3D11_TEXTURE2D_DESC, D3D11_USAGE_DEFAULT, D3D11_USAGE_STAGING,
                D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE, D3D11_VIDEO_PROCESSOR_CONTENT_DESC,
                D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC, D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0,
                D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC, D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0,
                D3D11_VIDEO_PROCESSOR_STREAM, D3D11_VIDEO_USAGE_PLAYBACK_NORMAL,
                D3D11_VPIV_DIMENSION_TEXTURE2D, D3D11_VPOV_DIMENSION_TEXTURE2D,
            },
            Dxgi::{
                Common::{
                    DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709,
                    DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709, DXGI_FORMAT,
                    DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_FORMAT_NV12, DXGI_MODE_ROTATION_IDENTITY,
                    DXGI_RATIONAL, DXGI_SAMPLE_DESC,
                },
                IDXGIDevice, IDXGIOutput1, DXGI_OUTDUPL_FRAME_INFO,
            },
            Gdi::{
                DeleteObject, GetDC, GetDIBits, GetObjectW, MonitorFromPoint, ReleaseDC, BITMAP,
                BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, MONITOR_DEFAULTTONEAREST,
            },
        },
        Media::MediaFoundation::*,
        System::{
            Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED},
            WinRT::{
                Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
                Graphics::Capture::IGraphicsCaptureItemInterop,
            },
        },
        UI::Shell::{
            IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK,
            SIIGBF_THUMBNAILONLY,
        },
    },
};

const FPS: u32 = 30;
/// Media Foundation counts time in units of 100 nanoseconds.
const FRAME_TIME: i64 = 10_000_000 / FPS as i64;

/// A part of the display that contains `screen`, in physical pixels.
pub struct Source {
    pub screen: (i32, i32),
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// One picture of a whole display. Games in exclusive fullscreen bypass the
/// desktop, and then only Desktop Duplication sees them: the other ways return
/// the desktop behind the game, without an error. So it comes first.
pub fn picture(screen: (i32, i32), width: u32, height: u32) -> Result<RgbaImage> {
    let gpu = Gpu::new()?;
    duplicate(&gpu, screen, width, height).or_else(|_| {
        let source = Source {
            screen,
            x: 0,
            y: 0,
            width,
            height,
        };
        let mut screen = Screen::open(&gpu, &source, width, height, false)?;
        screen.wait(&gpu, Duration::from_secs(1))?;
        gpu.read(&screen.picture, width, height)
    })
}

/// Fails for a display that is turned or belongs to another graphics card.
fn duplicate(gpu: &Gpu, (x, y): (i32, i32), width: u32, height: u32) -> Result<RgbaImage> {
    const LIMIT: Duration = Duration::from_millis(300);
    let monitor = unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST) };
    unsafe {
        let adapter = gpu.device.cast::<IDXGIDevice>()?.GetAdapter()?;
        let mut index = 0;
        let output = loop {
            let output = adapter.EnumOutputs(index)?;
            if output.GetDesc()?.Monitor == monitor {
                break output.cast::<IDXGIOutput1>()?;
            }
            index += 1;
        };
        let duplication = output.DuplicateOutput(&gpu.device)?;
        let begin = Instant::now();
        loop {
            let left = LIMIT.saturating_sub(begin.elapsed());
            let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut frame = None;
            duplication.AcquireNextFrame(left.as_millis() as u32, &mut info, &mut frame)?;
            // Without a time only the mouse moved, and the picture may be empty.
            if info.LastPresentTime != 0 {
                let texture: ID3D11Texture2D = frame.ok_or_else(|| Error::from(E_FAIL))?.cast()?;
                let mut description = D3D11_TEXTURE2D_DESC::default();
                texture.GetDesc(&mut description);
                if (description.Width, description.Height, description.Format)
                    != (width, height, DXGI_FORMAT_B8G8R8A8_UNORM)
                    || duplication.GetDesc().Rotation.0 > DXGI_MODE_ROTATION_IDENTITY.0
                {
                    return Err(Error::from(E_FAIL));
                }
                return gpu.read(&texture, width, height);
            }
            drop(frame);
            duplication.ReleaseFrame()?;
        }
    }
}

/// COM and Media Foundation for the current thread.
struct Runtime;

impl Runtime {
    fn new() -> Result<Self> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let runtime = Runtime;
            MFStartup(MF_VERSION, MFSTARTUP_FULL)?;
            Ok(runtime)
        }
    }
}

impl Drop for Runtime {
    fn drop(&mut self) {
        unsafe {
            let _ = MFShutdown();
            CoUninitialize();
        }
    }
}

/// Records until `stop` is set. `started` is called with the first frame.
pub fn record(
    source: &Source,
    path: &Path,
    stop: &AtomicBool,
    started: impl FnOnce(),
) -> std::result::Result<(), String> {
    Runtime::new()
        .and_then(|_runtime| run(source, path, stop, started))
        .map_err(|e| e.message().to_string())
}

fn run(source: &Source, path: &Path, stop: &AtomicBool, started: impl FnOnce()) -> Result<()> {
    let gpu = Gpu::new()?;
    // H.264 only knows even sizes.
    let (width, height) = (source.width & !1, source.height & !1);
    let hardware = hardware_works(&gpu, path, width, height).is_ok();
    let mut screen = Screen::open(&gpu, source, width, height, true)?;
    let colors = Colors::new(&gpu, &screen.picture, width, height)?;
    let encoder = Encoder::new(&gpu, path, width, height, hardware)?;

    screen.wait(&gpu, Duration::from_secs(3))?;
    started();

    let begin = Instant::now();
    let frame = Duration::from_nanos(FRAME_TIME as u64 * 100);
    let mut result;
    let mut index = 0;
    loop {
        // The screen only sends changes, so the last picture is repeated.
        result = screen
            .update(&gpu)
            .and_then(|_| colors.convert(&gpu))
            .and_then(|frame| encoder.write(&frame, index));
        // Checked at the end: a video without any frame would be damaged.
        if result.is_err() || stop.load(Ordering::Relaxed) {
            break;
        }
        // A slow computer skips frames instead of falling behind.
        index = (index + 1).max((begin.elapsed().as_nanos() / frame.as_nanos()) as i64);
        sleep((begin + frame * index as u32).saturating_duration_since(Instant::now()));
    }
    // What was recorded before a problem is still worth keeping.
    let finished = unsafe { encoder.writer.Finalize() };
    if index == 0 {
        result.and(finished)
    } else {
        finished
    }
}

/// Encoders in graphics cards refuse some sizes that the one in Windows accepts,
/// and may only say so after the first frames. So try before it matters.
fn hardware_works(gpu: &Gpu, path: &Path, width: u32, height: u32) -> Result<()> {
    let encoder = Encoder::new(gpu, path, width, height, true)?;
    let picture = gpu.texture(width, height, DXGI_FORMAT_B8G8R8A8_UNORM)?;
    let colors = Colors::new(gpu, &picture, width, height)?;
    for index in 0..3 {
        encoder.write(&colors.convert(gpu)?, index)?;
    }
    unsafe { encoder.writer.Finalize() }
}

struct Gpu {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
}

impl Gpu {
    fn new() -> Result<Self> {
        let (mut device, mut context) = (None, None);
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?;
        }
        let device: ID3D11Device = device.ok_or_else(|| Error::from(E_FAIL))?;
        let context = context.ok_or_else(|| Error::from(E_FAIL))?;
        // The encoder uses the device from its own threads.
        unsafe {
            let _ = device
                .cast::<ID3D11Multithread>()?
                .SetMultithreadProtected(true);
        }
        Ok(Self { device, context })
    }

    fn texture(&self, width: u32, height: u32, format: DXGI_FORMAT) -> Result<ID3D11Texture2D> {
        let description = D3D11_TEXTURE2D_DESC {
            Width: width,
            Height: height,
            MipLevels: 1,
            ArraySize: 1,
            Format: format,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: D3D11_BIND_RENDER_TARGET.0 as u32,
            ..Default::default()
        };
        let mut texture = None;
        unsafe {
            self.device
                .CreateTexture2D(&description, None, Some(&mut texture))?;
        }
        texture.ok_or_else(|| Error::from(E_FAIL))
    }

    /// Copies a picture from the graphics card.
    fn read(&self, picture: &ID3D11Texture2D, width: u32, height: u32) -> Result<RgbaImage> {
        let description = D3D11_TEXTURE2D_DESC {
            Width: width,
            Height: height,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_STAGING,
            CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
            ..Default::default()
        };
        let mut texture = None;
        let mut image = RgbaImage::new(width, height);
        let row = width as usize * 4;
        unsafe {
            self.device
                .CreateTexture2D(&description, None, Some(&mut texture))?;
            let texture = texture.ok_or_else(|| Error::from(E_FAIL))?;
            self.context.CopyResource(&texture, picture);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context
                .Map(&texture, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            for (y, out) in image.chunks_exact_mut(row).enumerate() {
                let start = mapped.pData.cast::<u8>().add(y * mapped.RowPitch as usize);
                let pixels = std::slice::from_raw_parts(start, row);
                for (to, from) in out
                    .as_chunks_mut::<4>()
                    .0
                    .iter_mut()
                    .zip(pixels.as_chunks::<4>().0)
                {
                    *to = [from[2], from[1], from[0], 255];
                }
            }
            self.context.Unmap(&texture, 0);
        }
        Ok(image)
    }
}

/// Keeps `picture` up to date with one part of a display.
struct Screen {
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    part: D3D11_BOX,
    picture: ID3D11Texture2D,
}

impl Screen {
    fn open(gpu: &Gpu, source: &Source, width: u32, height: u32, cursor: bool) -> Result<Self> {
        let point = POINT {
            x: source.screen.0,
            y: source.screen.1,
        };
        let monitor = unsafe { MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST) };
        let item: GraphicsCaptureItem = unsafe {
            factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?
                .CreateForMonitor(monitor)?
        };
        let device: IDirect3DDevice = unsafe {
            CreateDirect3D11DeviceFromDXGIDevice(&gpu.device.cast::<IDXGIDevice>()?)?.cast()?
        };
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &device,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            2,
            item.Size()?,
        )?;
        let session = pool.CreateCaptureSession(&item)?;
        session.SetIsCursorCaptureEnabled(cursor)?;
        // Older versions of Windows insist on their yellow border.
        let _ = session.SetIsBorderRequired(false);
        session.StartCapture()?;
        Ok(Self {
            pool,
            session,
            part: D3D11_BOX {
                left: source.x,
                top: source.y,
                front: 0,
                right: source.x + width,
                bottom: source.y + height,
                back: 1,
            },
            picture: gpu.texture(width, height, DXGI_FORMAT_B8G8R8A8_UNORM)?,
        })
    }

    fn wait(&mut self, gpu: &Gpu, limit: Duration) -> Result<()> {
        let waiting = Instant::now();
        while !self.update(gpu)? {
            if waiting.elapsed() > limit {
                return Err(Error::new(E_FAIL, "The screen did not send any picture."));
            }
            sleep(Duration::from_millis(5));
        }
        Ok(())
    }

    /// Takes over the newest frame. Returns whether there was one.
    fn update(&mut self, gpu: &Gpu) -> Result<bool> {
        let mut newest = None;
        // An error here only means that nothing changed on the screen.
        while let Ok(frame) = self.pool.TryGetNextFrame() {
            newest = Some(frame);
        }
        let Some(frame) = newest else {
            return Ok(false);
        };
        let access: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
        unsafe {
            let texture: ID3D11Texture2D = access.GetInterface()?;
            gpu.context.CopySubresourceRegion(
                &self.picture,
                0,
                0,
                0,
                0,
                &texture,
                0,
                Some(&self.part),
            );
        }
        frame.Close()?;
        Ok(true)
    }
}

impl Drop for Screen {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

/// Turns a picture into the YUV colors of a video. Media Foundation would do it
/// with the BT.601 matrix, while players expect BT.709 and show wrong colors.
struct Colors {
    device: ID3D11VideoDevice,
    context: ID3D11VideoContext1,
    layout: ID3D11VideoProcessorEnumerator,
    processor: ID3D11VideoProcessor,
    input: ID3D11VideoProcessorInputView,
    size: (u32, u32),
}

impl Colors {
    fn new(gpu: &Gpu, picture: &ID3D11Texture2D, width: u32, height: u32) -> Result<Self> {
        let rate = DXGI_RATIONAL {
            Numerator: FPS,
            Denominator: 1,
        };
        let content = D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
            InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
            InputFrameRate: rate,
            InputWidth: width,
            InputHeight: height,
            OutputFrameRate: rate,
            OutputWidth: width,
            OutputHeight: height,
            Usage: D3D11_VIDEO_USAGE_PLAYBACK_NORMAL,
        };
        unsafe {
            let device: ID3D11VideoDevice = gpu.device.cast()?;
            let context: ID3D11VideoContext1 = gpu.context.cast()?;
            let layout = device.CreateVideoProcessorEnumerator(&content)?;
            let processor = device.CreateVideoProcessor(&layout, 0)?;
            context.VideoProcessorSetStreamColorSpace1(
                &processor,
                0,
                DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709,
            );
            context.VideoProcessorSetOutputColorSpace1(
                &processor,
                DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709,
            );
            // Drivers may otherwise "improve" the picture.
            context.VideoProcessorSetStreamAutoProcessingMode(&processor, 0, false);
            let view = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
                FourCC: 0,
                ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
                Anonymous: D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0 {
                    Texture2D: D3D11_TEX2D_VPIV::default(),
                },
            };
            let mut input = None;
            device.CreateVideoProcessorInputView(picture, &layout, &view, Some(&mut input))?;
            Ok(Self {
                device,
                context,
                layout,
                processor,
                input: input.ok_or_else(|| Error::from(E_FAIL))?,
                size: (width, height),
            })
        }
    }

    /// A new texture each time, because the encoder still reads the earlier ones.
    fn convert(&self, gpu: &Gpu) -> Result<ID3D11Texture2D> {
        let frame = gpu.texture(self.size.0, self.size.1, DXGI_FORMAT_NV12)?;
        let view = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
            ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
            Anonymous: D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0 {
                Texture2D: D3D11_TEX2D_VPOV::default(),
            },
        };
        let mut stream = D3D11_VIDEO_PROCESSOR_STREAM {
            Enable: true.into(),
            pInputSurface: ManuallyDrop::new(Some(self.input.clone())),
            ..Default::default()
        };
        unsafe {
            let mut output = None;
            self.device.CreateVideoProcessorOutputView(
                &frame,
                &self.layout,
                &view,
                Some(&mut output),
            )?;
            let output = output.ok_or_else(|| Error::from(E_FAIL))?;
            let result = self.context.VideoProcessorBlt(
                &self.processor,
                &output,
                0,
                std::slice::from_ref(&stream),
            );
            ManuallyDrop::drop(&mut stream.pInputSurface);
            result?;
        }
        Ok(frame)
    }
}

struct Encoder {
    writer: IMFSinkWriter,
    stream: u32,
}

impl Encoder {
    fn new(gpu: &Gpu, path: &Path, width: u32, height: u32, hardware: bool) -> Result<Self> {
        let both = |a: u32, b: u32| (u64::from(a) << 32) | u64::from(b);
        let format = |subtype| -> Result<IMFMediaType> {
            unsafe {
                let format = MFCreateMediaType()?;
                format.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
                format.SetGUID(&MF_MT_SUBTYPE, subtype)?;
                format.SetUINT64(&MF_MT_FRAME_SIZE, both(width, height))?;
                format.SetUINT64(&MF_MT_FRAME_RATE, both(FPS, 1))?;
                format.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, both(1, 1))?;
                format.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
                Ok(format)
            }
        };
        unsafe {
            let mut attributes = None;
            MFCreateAttributes(&mut attributes, 3)?;
            let attributes = attributes.ok_or_else(|| Error::from(E_FAIL))?;
            attributes.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MPEG4)?;
            if hardware {
                let (mut token, mut manager) = (0, None);
                MFCreateDXGIDeviceManager(&mut token, &mut manager)?;
                let manager: IMFDXGIDeviceManager = manager.ok_or_else(|| Error::from(E_FAIL))?;
                manager.ResetDevice(&gpu.device, token)?;
                attributes.SetUnknown(&MF_SINK_WRITER_D3D_MANAGER, &manager)?;
                attributes.SetUINT32(&MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, 1)?;
            }
            let file = HSTRING::from(path.to_string_lossy().replace('/', "\\"));
            let writer = MFCreateSinkWriterFromURL(&file, None, &attributes)?;

            let output = format(&MFVideoFormat_H264)?;
            output.SetUINT32(&MF_MT_AVG_BITRATE, bitrate(width, height))?;
            output.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High.0 as u32)?;
            // Without these, players guess the colors from the size of the video.
            output.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
            output.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709.0 as u32)?;
            output.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709.0 as u32)?;
            output.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)?;
            let stream = writer.AddStream(&output)?;

            let input = format(&MFVideoFormat_NV12)?;
            writer.SetInputMediaType(stream, &input, None)?;
            writer.BeginWriting()?;
            Ok(Self { writer, stream })
        }
    }

    fn write(&self, frame: &ID3D11Texture2D, index: i64) -> Result<()> {
        unsafe {
            let buffer = MFCreateDXGISurfaceBuffer(&ID3D11Texture2D::IID, frame, 0, false)?;
            buffer.SetCurrentLength(buffer.cast::<IMF2DBuffer>()?.GetContiguousLength()?)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(index * FRAME_TIME)?;
            sample.SetSampleDuration(FRAME_TIME)?;
            self.writer.WriteSample(self.stream, &sample)
        }
    }
}

/// Enough for sharp text; still pictures take far less than this.
fn bitrate(width: u32, height: u32) -> u32 {
    (width * height / 10 * FPS).clamp(1_000_000, 40_000_000)
}

/// The picture Explorer shows for a file.
pub fn thumbnail(path: &Path, width: u32, height: u32) -> std::result::Result<RgbaImage, String> {
    Runtime::new()
        .and_then(|_runtime| shell_picture(path, width, height))
        .map_err(|e| e.message().to_string())
}

fn shell_picture(path: &Path, width: u32, height: u32) -> Result<RgbaImage> {
    let file = HSTRING::from(path.to_string_lossy().replace('/', "\\"));
    unsafe {
        let factory: IShellItemImageFactory = SHCreateItemFromParsingName(&file, None)?;
        let size = SIZE {
            cx: width as i32,
            cy: height as i32,
        };
        let bitmap = factory.GetImage(size, SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK)?;
        let mut info = BITMAP::default();
        GetObjectW(
            bitmap.into(),
            size_of::<BITMAP>() as i32,
            Some((&raw mut info).cast()),
        );
        let (width, height) = (info.bmWidth, info.bmHeight.abs());
        let mut header = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height, // from top to bottom
                biPlanes: 1,
                biBitCount: 32,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut pixels = vec![0u8; width as usize * height as usize * 4];
        let screen = GetDC(None);
        let rows = GetDIBits(
            screen,
            bitmap,
            0,
            height as u32,
            Some(pixels.as_mut_ptr().cast()),
            &mut header,
            DIB_RGB_COLORS,
        );
        ReleaseDC(None, screen);
        let _ = DeleteObject(bitmap.into());
        for pixel in pixels.as_chunks_mut::<4>().0 {
            pixel.swap(0, 2);
            pixel[3] = 255;
        }
        RgbaImage::from_raw(width as u32, height as u32, pixels)
            .filter(|_| rows != 0)
            .ok_or_else(|| Error::from(E_FAIL))
    }
}
