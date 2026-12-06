import { ScanFace } from "lucide-react";
export function Brand() {
  return (
    <a className="brand" href="/" aria-label="EashID home">
      <ScanFace strokeWidth={2.3} />
      Eash<span>ID</span>
    </a>
  );
}
