export function Placeholder({ title, note }: { title: string; note: string }) {
  return (
    <div className="screen">
      <header className="screen-head">
        <h1>{title}</h1>
      </header>
      <p className="muted">{note}</p>
    </div>
  );
}
