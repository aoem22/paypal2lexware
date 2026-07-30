const nodes = [
  ["Stripe", "Balance transactions lesen"],
  ["Invoice", "paid, EUR, PDF, Steuerdaten prüfen"],
  ["VAT", "MwSt aus Stripe klassifizieren"],
  ["Kontakt", "Sammelkontakt oder Einzelkontakt"],
  ["Lexware", "Beleg anlegen und PDF anhängen"],
  ["Review", "Unklare Fälle stoppen"]
] as const;

export function FlowRail() {
  return (
    <div className="flow-rail" aria-label="Stripe to Lexware sync flow">
      {nodes.map(([title, description]) => (
        <div className="flow-node" key={title}>
          <strong>{title}</strong>
          <span>{description}</span>
        </div>
      ))}
    </div>
  );
}
