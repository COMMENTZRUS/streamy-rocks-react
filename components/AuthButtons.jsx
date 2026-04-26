export function AuthButtons() {
  return (
    <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
      <a className="btn btn-primary" href="/login">
        Start Streaming
      </a>
      <a className="btn btn-secondary" href="/preorder">
        Pre-order
      </a>
    </div>
  );
}
