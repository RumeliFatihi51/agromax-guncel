export default function BlueWorkspaceHeader({ title, description, icon: Icon, artwork, children }) {
  return <header className="blue-workspace-header" data-artwork={artwork}>
    <div className="blue-workspace-intro">
      {Icon && <span className="blue-workspace-icon"><Icon size={23} aria-hidden="true"/></span>}
      <h1>{title}</h1>
      {description && <p>{description}</p>}
      {children && <div className="blue-workspace-actions">{children}</div>}
    </div>
  </header>;
}
