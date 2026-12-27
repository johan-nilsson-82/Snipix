import { useEffect, useState } from "react";
import { api, errorMessage, type SavedCapture } from "../platform/api";
import { Dialog } from "./Dialog";

/** Plays a recording and hands the file to other programs. */
export function VideoDialog(props: { video: SavedCapture; onClose: () => void }) {
  const { name, path } = props.video;
  const [source, setSource] = useState<string>();
  const [message, setMessage] = useState(`Saved to ${path}`);
  useEffect(() => {
    api.videoSource(name).then(setSource, (e) => setMessage(errorMessage(e)));
  }, [name]);
  const run = (action: Promise<unknown>, done?: string) =>
    action.then(
      () => done && setMessage(done),
      (e) => setMessage(errorMessage(e)),
    );

  return (
    <Dialog title={name.replace(/\.mp4$/i, "")} className="video-dialog" onClose={props.onClose}>
      {/* biome-ignore lint/a11y/useMediaCaption: recordings have no sound */}
      <video
        src={source}
        controls
        onError={() => setMessage("This video cannot be played. The file may be damaged.")}
      />
      <p className="path" role="status">
        {message}
      </p>
      <div className="buttons">
        <button type="button" onClick={() => run(api.showInFolder(name))}>
          Show in folder
        </button>
        <button
          type="button"
          title="Paste it into a chat, an email or a folder"
          onClick={() => run(api.copyFile(name), "The file is copied. Paste it where you need it.")}
        >
          Copy file
        </button>
        <button type="button" className="primary" onClick={props.onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}
