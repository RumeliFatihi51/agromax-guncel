import { useId } from "react";
import { AlertCircle, CheckCircle2, CircleHelp } from "lucide-react";

export function Metric({ label, value, caption, tone }) {
  return <div className="econ-metric" data-tone={tone}>
    <dt>{label}</dt><dd>{value}</dd>{caption&&<small>{caption}</small>}
  </div>;
}
export function Status({ children, tone="neutral" }) {
  return <span className="econ-status" data-tone={tone}>{children}</span>;
}
export function Panel({ as:Element="section", title, subtitle, icon:Icon, action, children, id, className="" }) {
  const heading=useId();
  return <Element className={"econ-panel "+className} aria-labelledby={heading} id={id}>
    <header className="econ-panel-heading">
      <div>{Icon&&<Icon size={23} aria-hidden="true"/>}
        <div><h5 id={heading}>{title}</h5>{subtitle&&<p>{subtitle}</p>}</div>
      </div>
      {action}
    </header>
    {children}
  </Element>;
}
export function Notice({ children,variant="note" }) {
  const Icon=variant==="error"?AlertCircle:variant==="success"?CheckCircle2:CircleHelp;
  return <div className="econ-notice" data-tone={variant} role={variant==="error"?"alert":variant==="success"?"status":undefined}>
    <Icon size={17} aria-hidden="true"/><div>{children}</div>
  </div>;
}
export function Field({ label, hint, unit, children }) {
  return <label className="econ-field">
    <span>{label}{unit&&<small>{unit}</small>}</span>
    {children}
    {hint&&<small className="econ-field-hint">{hint}</small>}
  </label>;
}
export function Numeric({ label, name, value, onChange, unit, hint, min=0, max, step="any", required=true, disabled=false }) {
  return <Field {...{label,unit,hint}}>
    <input type="number" name={name} min={min} max={max} step={step} required={required} disabled={disabled}
      value={value} inputMode={step===1?"numeric":"decimal"} onChange={event=>onChange(event.target.value)}/>
  </Field>;
}
export function Selector({ label, value, onChange, options, hint, empty, disabled=false, required=false }) {
  return <Field {...{label,hint}}><select value={value} onChange={event=>onChange(event.target.value)} {...{disabled,required}}>
    {empty&&<option value="">{empty}</option>}
    {options.map(row=><option key={row.value} value={row.value} disabled={row.disabled}>{row.label}</option>)}
  </select></Field>;
}
export function SectionDisclosure({ label, caption, children, open=false }) {
  return <details className="econ-disclosure" open={open||undefined}>
    <summary><span><strong>{label}</strong>{caption&&<small>{caption}</small>}</span></summary>
    <div>{children}</div>
  </details>;
}
