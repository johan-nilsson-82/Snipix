import { useEffect, useState } from "react";
import { api } from "../platform/api";

/** Outline around the recorded part of the screen; clicks go through it. */
export function RecorderFrame() {
  return <div className="recorder-frame" />;
}

/** Shows that a recording runs, and stops it. */
export function RecorderBar() {
  const [seconds, setSeconds] = useState(0);
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    const update = () => void api.recordingTime().then((ms) => setSeconds(Math.floor(ms / 1000)));
    update();
    const timer = setInterval(update, 250);
    return () => clearInterval(timer);
  }, []);

  const two = (n: number) => String(n).padStart(2, "0");
  return (
    <div className="recorder-bar">
      <i />
      <span className="numbers" role="timer" aria-label="Recording time">
        {Math.floor(seconds / 60)}:{two(seconds % 60)}
      </span>
      <button
        type="button"
        className="primary"
        disabled={stopping}
        onClick={() => {
          setStopping(true);
          void api.stopRecording();
        }}
      >
        Stop
      </button>
    </div>
  );
}
