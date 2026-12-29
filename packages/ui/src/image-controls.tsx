import { useState, type ReactElement } from "react";

export function ImageControls({ alt, onAltChange, onDelete }: {
  alt: string;
  onAltChange: (alt: string) => void;
  onDelete: () => void;
}): ReactElement {
  const [invalid, setInvalid] = useState(false);
  return <div className="image-controls" role="group" aria-label="Image controls">
    <label>Alt text <input value={alt} aria-describedby={invalid ? "image-alt-error" : undefined}
      aria-invalid={invalid || undefined} onChange={(event) => {
        const value = event.target.value;
        if (value.includes("]")) { setInvalid(true); return; }
        setInvalid(false);
        onAltChange(value);
      }} /></label>
    <button type="button" className="btn" onClick={onDelete}>Delete image</button>
    {invalid && <span id="image-alt-error" role="status">Alt text cannot contain ].</span>}
    <span className="table-controls__hint">Alt+F10: image controls</span>
  </div>;
}
