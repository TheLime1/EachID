import { ScanFace } from "lucide-react";
export function Brand() {
  return (
    <a className="brand" href="/" aria-label="EachID home">
      <ScanFace strokeWidth={2.3} />
      Each<span>ID</span>
    </a>
  );
}
