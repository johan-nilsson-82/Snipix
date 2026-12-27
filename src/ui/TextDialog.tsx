import { useState } from "react";
import { Dialog } from "./Dialog";

/** Text read from a picture, which can be corrected and copied again. */
export function TextDialog(props: {
  text: string;
  onCopy: (text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(props.text);
  return (
    <Dialog title="Text copied" className="text-dialog" onClose={props.onClose}>
      <p>It is on the clipboard. Correct mistakes here if needed and copy it again.</p>
      <textarea
        aria-label="Text from the picture"
        value={text}
        rows={12}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="buttons">
        <button type="button" disabled={!text} onClick={() => props.onCopy(text)}>
          Copy again
        </button>
        <button type="button" className="primary" onClick={props.onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
