export function InstallationSteps({
  current,
  track = false,
}: {
  current: 0 | 1 | 2;
  track?: boolean;
}) {
  return (
    <div className="setup-steps" data-current={current} data-track={track}>
      <ol aria-label="Installation steps">
        {["Access", "Activation", "Company"].map((label, index) => (
          <li key={label} aria-current={current === index ? "step" : undefined}>
            {label}
          </li>
        ))}
      </ol>
      <span className="setup-index" aria-hidden="true" />
    </div>
  );
}
