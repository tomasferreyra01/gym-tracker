/** The app icon itself, so the wordmark matches what sits on the home screen. */
const logoSrc = `${import.meta.env.BASE_URL}favicon.png`;

export function Brand() {
  return (
    <p className="brand">
      <img className="brand-logo" src={logoSrc} alt="" width={22} height={22} />
      <span>
        Lif<span className="brand-light">track</span>
      </span>
    </p>
  );
}
