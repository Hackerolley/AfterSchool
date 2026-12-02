import { useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";

export default function PasswordInput({ className = "", ...inputProps }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="password-input-wrap">
      <input
        {...inputProps}
        className={`password-input ${className}`.trim()}
        type={visible ? "text" : "password"}
      />
      <button
        className="password-toggle"
        type="button"
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        title={visible ? "Hide password" : "Show password"}
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}

export function PasswordField({ label, hint, ...inputProps }) {
  const id = useId();
  return (
    <div className="form-field">
      <label htmlFor={id}>{label}</label>
      <PasswordInput {...inputProps} id={id} />
      {hint && <small>{hint}</small>}
    </div>
  );
}
