import { ActivateDevicePanel } from "../../components/ActivateDevicePanel";

export default async function ActivatePage({ searchParams }) {
  const resolved = (await searchParams) || {};
  const initialCode = typeof resolved.code === "string" ? resolved.code : "";
  return (
    <main className="container">
      <ActivateDevicePanel initialCode={initialCode} />
    </main>
  );
}
