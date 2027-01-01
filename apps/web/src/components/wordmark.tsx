export function Wordmark({ companyName }: { companyName?: string }) {
  return (
    <span className="wordmark">
      <svg viewBox="0 0 32 32" className="wordmark-marker" aria-hidden="true">
        <path d="M0 27 8 5h6L6 27zm9 0 8-22h6l-8 22zm9 0 8-22h6l-8 22z" />
      </svg>
      {companyName ? (
        <span className="permit-brand-text">
          <span>{companyName}</span>
          <span className="permit-brand-product">Permit to Work</span>
        </span>
      ) : (
        "Permit to Work"
      )}
    </span>
  );
}
