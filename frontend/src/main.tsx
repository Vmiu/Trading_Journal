import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { features } from "./features/registry";
import type { Currency } from "./api";
import "./style.css";
function App() {
  const linked = () => window.location.hash.startsWith("#symbols?");
  const linkedCurrency = (): Currency =>
    new URLSearchParams(window.location.hash.split("?")[1] || "").get(
      "currency",
    ) === "USD"
      ? "USD"
      : "HKD";
  const [currency, setCurrency] = useState<Currency>(
    linked() ? linkedCurrency() : "HKD",
  );
  const [active, setActive] = useState(linked() ? "symbols" : features[0].id);
  useEffect(() => {
    const navigate = () => {
      if (window.location.hash.startsWith("#symbols?")) {
        setActive("symbols");
        setCurrency(
          new URLSearchParams(window.location.hash.split("?")[1]).get(
            "currency",
          ) === "USD"
            ? "USD"
            : "HKD",
        );
      }
    };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  const [revision, setRevision] = useState(0);
  const Feature = features.find((f) => f.id === active)!.component;
  return (
    <div className="app-shell">
      <aside>
        <a className="brand" href="/">
          <span className="brand-mark">tj</span>
          <span>
            Trading
            <br />
            Journal
          </span>
        </a>
        <p className="nav-caption">WORKSPACE</p>
        <nav aria-label="Journal">
          {features.map((f) => (
            <button
              key={f.id}
              className={active === f.id ? "nav-item active" : "nav-item"}
              onClick={() => {
                window.location.hash = "";
                setActive(f.id);
              }}
            >
              {f.label}
            </button>
          ))}
        </nav>
        <div className="local-note">
          <span className="local-dot" />
          Local workspace
          <p>
            Stored on this computer.
            <br />
            Available without internet.
          </p>
        </div>
      </aside>
      <div className="content">
        <div className="topbar">
          <span className="breadcrumb">
            Journal <span>/</span>{" "}
            {features.find((f) => f.id === active)!.label}
          </span>
          <div
            className="currency-switch"
            role="group"
            aria-label="Display currency"
          >
            {(["HKD", "USD"] as Currency[]).map((c) => (
              <button
                key={c}
                aria-pressed={currency === c}
                onClick={() => {
                  window.location.hash = "";
                  setCurrency(c);
                }}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
        <main>
          <Feature
            key={`${active}-${currency}`}
            currency={currency}
            revision={revision}
            onChanged={() => setRevision((r) => r + 1)}
          />
        </main>
        <footer>
          Currency view · {currency} · Reported equivalents labeled separately ·
          No cross-currency totals
        </footer>
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
