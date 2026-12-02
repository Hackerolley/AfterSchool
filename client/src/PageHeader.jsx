import { ChevronRight } from "lucide-react";

export default function PageHeader({
  eyebrow,
  title,
  description,
  action,
  breadcrumbs = [],
  icon: Icon,
  variant = "compact",
  className = "",
}) {
  return (
    <header className={`page-header page-header-${variant} ${className}`.trim()}>
      {breadcrumbs.length > 0 && (
        <nav className="page-header-breadcrumbs" aria-label="Breadcrumb">
          {breadcrumbs.map((item, index) => (
            <span key={`${item}-${index}`}>
              {index > 0 && <ChevronRight size={13} aria-hidden="true" />}
              {item}
            </span>
          ))}
        </nav>
      )}
      <div className="page-header-row">
        <div className="page-header-copy">
          {eyebrow && <p className="eyebrow">{eyebrow}</p>}
          <div className="page-header-title">
            {Icon && <span className="page-header-icon"><Icon size={20} aria-hidden="true" /></span>}
            <h1>{title}</h1>
          </div>
          {description && <p className="page-header-description">{description}</p>}
        </div>
        {action && <div className="page-header-actions">{action}</div>}
      </div>
    </header>
  );
}
