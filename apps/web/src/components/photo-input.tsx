"use client";

import { useRef, useState } from "react";

/**
 * A photo picker that shrinks the picture in the browser before it is sent: at most 2,000 px on
 * the long side, saved as JPEG. Redrawing it also drops the camera's hidden notes (position, device).
 */
export function PhotoInput({ accept, label, busy }: { accept: string; label: string; busy: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [working, setWorking] = useState(false);

  async function shrink(file: File): Promise<File> {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.86));
    if (!blob) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" });
  }

  return (
    <>
      <input
        ref={ref} type="file" name="file" accept={accept} required aria-label={label}
        onChange={async (e) => {
          const input = e.currentTarget;
          const file = input.files?.[0];
          if (!file || input.dataset.done === file.name) return;
          setWorking(true);
          try {
            const small = await shrink(file);
            const dt = new DataTransfer();
            dt.items.add(small);
            input.dataset.done = small.name;
            input.files = dt.files;
          } catch {
            // The server still checks the size and removes the camera's notes.
          } finally {
            setWorking(false);
          }
        }}
      />
      {working && <span className="muted small" role="status">{busy}</span>}
    </>
  );
}
