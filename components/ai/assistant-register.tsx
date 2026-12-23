/** Trim marks and colour separations for the print proof. */
export function Registration() {
  return (
    <svg className="sheet-register" viewBox="0 0 122 24" fill="none" aria-hidden>
      <g stroke="currentColor"><path d="M0 12H24M12 0V24M98 12H122M110 0V24"/><circle cx="12" cy="12" r="7"/><circle cx="110" cy="12" r="7"/></g>
      {["var(--foreground)", "var(--primary)", "var(--late)"].map((color, i) => (
        <g key={color} fill={`hsl(${color})`}>
          <rect x={29 + 22*i} y="4" width="12" height="16"/>
          <rect x={41 + 22*i} y="4" opacity=".55" width="8" height="16"/>
        </g>
      ))}
    </svg>
  );
}
