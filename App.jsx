import { useEffect, useState } from "react";

/**
 * CONTROL A – MVP (OHNE LOGIN) – STABIL
 * ✅ Setup: Name + Rolle (Verein im Setup weg)
 * ✅ Tabs: Dashboard / Kalender / Material / Spieler / Trainingsinhalte / Einstellungen
 * ✅ U17 / U19 Umschaltung
 * ✅ Material Ampel: qty >= min grün, sonst rot
 * ✅ Spieler Ampel: fit grün, angeschlagen orange, verletzt rot
 * ✅ Dashboard übersichtlicher + bunter
 * ✅ Wasserzeichen "Control A" im Hintergrund
 * ✅ Alles in LocalStorage (debounced Autosave)
 * ✅ Export/Import JSON
 * ✅ Überall Zurückpfeil (außer Setup), Fallback zurück Dashboard
 * ✅ Überall Löschen (Einträge) + zusätzliche "Alle löschen" Buttons pro Bereich
 * ✅ Trainingsinhalte: Video-Link + lokaler Video-Upload (IndexedDB, nur dieses Gerät/Browser)
 */

const STORAGE_KEY = "control_a_no_auth_v2_light";

/* ===================== KONFIG ===================== */

const ROLES = {
  COORD: "Koordinator",
  TM: "Team Manager",
  COACH: "Trainer",
  STAFF: "Betreuer",
  PHYSIO: "Physiotherapeut",
  ADMIN: "Admin",
};
const ROLE_OPTIONS = [ROLES.COORD, ROLES.TM, ROLES.COACH, ROLES.STAFF, ROLES.PHYSIO, ROLES.ADMIN];
const TEAMS = ["U17", "U19"];

/* ===================== THEME (HELL) ===================== */

const THEME = {
  red: "#c4001a",
  bg: "#f4f6f8",
  card: "#ffffff",
  text: "#0b0c0f",
  muted: "#6b7280",
  border: "rgba(15, 23, 42, 0.10)",
  border2: "rgba(15, 23, 42, 0.14)",
  shadow: "0 18px 60px rgba(15,23,42,0.08)",
  soft: "rgba(15,23,42,0.03)",
};

/* ===================== HELPERS ===================== */

const uuid = () =>
  globalThis.crypto && typeof globalThis.crypto.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `id_${Date.now()}_${Math.random().toString(16).slice(2)}`;

function clampStr(s) {
  return (s || "").toString().trim();
}

function initialState() {
  return {
    profile: null, // { displayName, role }
    clubName: "Mein Verein",
    team: "U17",
    material: { U17: [], U19: [] }, // [{id,name,qty,min,unit}]
    calendar: { U17: [], U19: [] }, // [{id,title,date,time,location}]
    players: { U17: [], U19: [] }, // [{id,name,position,status,note}]
    trainings: { U17: [], U19: [] }, // [{id,title,date,category,videoUrl,videoId,notes}]
  };
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return initialState();
    const parsed = JSON.parse(raw);
    return {
      ...initialState(),
      ...parsed,
      material: parsed.material || { U17: [], U19: [] },
      calendar: parsed.calendar || { U17: [], U19: [] },
      players: parsed.players || { U17: [], U19: [] },
      trainings: parsed.trainings || { U17: [], U19: [] },
    };
  } catch {
    return initialState();
  }
}

function save(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function toISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

/* ===== Export / Import helpers ===== */

function downloadJSON(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = reject;
    reader.readAsText(file);
  });
}

/* ===== Local video upload (IndexedDB) ===== */

const VIDEO_DB = "controlA_videos_db";
const VIDEO_STORE = "videos";

function openVideoDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(VIDEO_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VIDEO_STORE)) db.createObjectStore(VIDEO_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function putVideoBlob(key, blob) {
  const db = await openVideoDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(VIDEO_STORE, "readwrite");
    tx.objectStore(VIDEO_STORE).put(blob, key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function getVideoBlob(key) {
  const db = await openVideoDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(VIDEO_STORE, "readonly");
    const req = tx.objectStore(VIDEO_STORE).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

/* ===================== APP ===================== */

export default function App() {
  const [state, setState] = useState(load());
  const [tab, setTab] = useState("dashboard");
  const [history, setHistory] = useState(["dashboard"]);

  // ✅ Debounced autosave
  useEffect(() => {
    const t = setTimeout(() => save(state), 250);
    return () => clearTimeout(t);
  }, [state]);

  const role = state.profile?.role || ROLE_OPTIONS[0];
  const team = state.team || "U17";
  const material = state.material?.[team] || [];
  const calendar = state.calendar?.[team] || [];
  const players = state.players?.[team] || [];
  const trainings = state.trainings?.[team] || [];

  const lowStock = material.filter((m) => Number(m.qty) < Number(m.min));
  const injured = players.filter((p) => p.status === "verletzt");

  const upcoming = (() => {
    const now = new Date();
    const toStamp = (e) => {
      const d = e.date || "9999-12-31";
      const t = e.time || "23:59";
      return new Date(`${d}T${t}:00`);
    };
    return [...calendar]
      .filter((e) => toStamp(e) >= now)
      .sort((a, b) => toStamp(a) - toStamp(b))
      .slice(0, 3);
  })();

  function go(next) {
    setTab(next);
    setHistory((h) => {
      if (h[h.length - 1] === next) return h;
      return [...h, next];
    });
  }

  function goBack() {
    setHistory((h) => {
      if (h.length <= 1) return h;
      const next = h[h.length - 2];
      setTab(next);
      return h.slice(0, -1);
    });
  }

  const isSetup = !state.profile;

  return (
    <div className="page">
      <GlobalStyles />

      <TopBar
        // ✅ immer Zurück (außer Setup)
        showBack={!isSetup}
        onBack={() => {
          if (history.length > 1) goBack();
          else go("dashboard");
        }}
        profile={state.profile}
        clubName={state.clubName}
        onReset={() => {
          localStorage.removeItem(STORAGE_KEY);
          setState(initialState());
          setTab("dashboard");
          setHistory(["dashboard"]);
        }}
      />

      <div className="appContainer">
        {isSetup ? (
          <SetupCard
            onSave={(profile) => {
              setState((s) => ({ ...s, profile }));
            }}
          />
        ) : (
          <>
            <HeaderArea
              clubName={state.clubName}
              role={role}
              team={team}
              lowStockCount={lowStock.length}
              injuredCount={injured.length}
              upcomingCount={upcoming.length}
              onTeamChange={(t) => setState((s) => ({ ...s, team: t }))}
            />

            <NavRow tab={tab} onChange={(v) => go(v)} />

            {tab === "dashboard" && (
              <Dashboard team={team} upcoming={upcoming} lowStock={lowStock} injured={injured} onGo={go} />
            )}

            {tab === "kalender" && (
              <CalendarMonth
                role={role}
                events={calendar}
                onChange={(events) =>
                  setState((s) => ({ ...s, calendar: { ...s.calendar, [team]: events } }))
                }
              />
            )}

            {tab === "material" && (
              <Material
                role={role}
                items={material}
                onChange={(items) =>
                  setState((s) => ({ ...s, material: { ...s.material, [team]: items } }))
                }
              />
            )}

            {tab === "spieler" && (
              <Players
                role={role}
                players={players}
                onChange={(playersNew) =>
                  setState((s) => ({ ...s, players: { ...s.players, [team]: playersNew } }))
                }
              />
            )}

            {tab === "trainings" && (
              <Trainings
                role={role}
                items={trainings}
                onChange={(items) =>
                  setState((s) => ({ ...s, trainings: { ...s.trainings, [team]: items } }))
                }
              />
            )}

            {tab === "einstellungen" && (
              <Settings
                state={state}
                onSave={(nextOrPatch) =>
                  setState((s) => {
                    // Import liefert kompletten State -> ersetzen
                    if (
                      nextOrPatch &&
                      typeof nextOrPatch === "object" &&
                      nextOrPatch.material &&
                      nextOrPatch.calendar &&
                      nextOrPatch.players
                    ) {
                      return nextOrPatch;
                    }
                    return { ...s, ...nextOrPatch };
                  })
                }
                onReset={() => {
                  localStorage.removeItem(STORAGE_KEY);
                  setState(initialState());
                  setTab("dashboard");
                  setHistory(["dashboard"]);
                }}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ===================== GLOBAL STYLES ===================== */

function GlobalStyles() {
  return (
    <style>{`
      :root { color-scheme: light; }
      html, body { height: 100%; }
      body { margin: 0; background: ${THEME.bg}; font-family: system-ui, -apple-system, Segoe UI, Arial; color: ${THEME.text}; }
      * { box-sizing: border-box; }

      .page {
        min-height: 100vh;
        background: ${THEME.bg};
        position: relative;
        overflow-x: hidden;
      }

      /* ✅ garantiert mittig (Kollisionsfrei) */
      .appContainer {
        width: 100%;
        max-width: 1100px;
        margin-left: auto;
        margin-right: auto;
        padding: 18px;
        display: grid;
        gap: 14px;
      }

      .card { background: ${THEME.card}; border: 1px solid ${THEME.border}; border-radius: 18px; box-shadow: ${THEME.shadow}; padding: 16px; }
      .cardSoft { background: ${THEME.card}; border: 1px solid ${THEME.border}; border-radius: 18px; padding: 14px; box-shadow: 0 10px 30px rgba(15,23,42,0.06); }

      .row { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
      .muted { color: ${THEME.muted}; font-weight: 700; }

      .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
      @media (max-width: 860px) { .grid2 { grid-template-columns: 1fr; } }

      .input { width: 100%; padding: 12px 14px; border-radius: 14px; border: 1px solid ${THEME.border}; background: ${THEME.soft}; color: ${THEME.text}; outline: none; font-size: 14px; }
      .select { padding: 10px 12px; border-radius: 12px; border: 1px solid ${THEME.border2}; background: white; color: ${THEME.text}; font-weight: 800; outline: none; }

      .btnPrimary { padding: 10px 12px; border-radius: 14px; border: none; background: ${THEME.text}; color: white; font-weight: 900; cursor: pointer; }
      .btnGhost { padding: 10px 12px; border-radius: 14px; border: 1px solid ${THEME.border2}; background: white; color: ${THEME.text}; font-weight: 900; cursor: pointer; }

      .pill { padding: 6px 10px; border-radius: 999px; border: 1px solid ${THEME.border}; background: white; font-weight: 900; font-size: 12px; }
      .pillOk { border-color: rgba(2,122,72,0.25); background: rgba(2,122,72,0.08); color: #027a48; }
      .pillBad { border-color: rgba(196,0,26,0.25); background: rgba(196,0,26,0.08); color: ${THEME.red}; }
      .pillWarn { border-color: rgba(181,71,8,0.25); background: rgba(181,71,8,0.08); color: #b54708; }

      .h1 { font-size: 26px; font-weight: 950; margin: 0; }
      .h2 { font-size: 18px; font-weight: 950; margin: 0; }

      /* Kalender */
      .calWrap { display: grid; gap: 12px; }
      .calHead { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
      .calGrid { display: grid; grid-template-columns: repeat(7, 1fr); border: 1px solid ${THEME.border}; border-radius: 16px; overflow: hidden; background: white; }
      .calDow { padding: 10px; font-weight: 900; color: ${THEME.muted}; background: ${THEME.soft}; border-bottom: 1px solid ${THEME.border}; font-size: 12px; }
      .calCell { min-height: 92px; padding: 10px; border-right: 1px solid ${THEME.border}; border-bottom: 1px solid ${THEME.border}; cursor: pointer; position: relative; }
      .calCell:nth-child(7n) { border-right: none; }
      .calNum { font-weight: 950; }
      .calMuted { color: ${THEME.muted}; }
      .calSelected { outline: 2px solid rgba(196,0,26,0.25); background: rgba(196,0,26,0.03); }
      .dotRow { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
      .dot { width: 8px; height: 8px; border-radius: 999px; background: ${THEME.red}; }
      .dot2 { background: #027a48; }
      .dot3 { background: #b54708; }

      /* Dashboard responsive */
      @media (max-width: 980px) { .dashMain { grid-template-columns: 1fr !important; } }

      /* ✅ Wasserzeichen */
      .page::before{
        content: "Control A";
        position: fixed;
        left: 50%;
        top: 62%;
        transform: translate(-50%, -50%) rotate(-10deg);
        font-size: clamp(70px, 13vw, 180px);
        font-weight: 950;
        letter-spacing: 2px;
        color: rgba(15, 23, 42, 0.06);
        pointer-events: none;
        z-index: 0;
        white-space: nowrap;
      }
      .page > * { position: relative; z-index: 1; }
    `}</style>
  );
}

/* ===================== TOP BAR ===================== */

function TopBar({ showBack, onBack, profile, clubName, onReset }) {
  return (
    <div style={{ background: "white", borderBottom: `1px solid ${THEME.border}` }}>
      <div
        className="appContainer"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          paddingTop: 12,
          paddingBottom: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {showBack ? (
            <button className="btnGhost" onClick={onBack} title="Zurück">
              ←
            </button>
          ) : null}

          <div style={{ fontWeight: 950, letterSpacing: 0.2, fontSize: 18 }}>
            <span style={{ color: THEME.text }}>Control</span>{" "}
            <span style={{ color: THEME.red }}>A</span>
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          {profile ? (
            <span className="muted">
              {(profile?.displayName || "Nutzer")} • {profile?.role} • {clubName}
            </span>
          ) : (
            <span className="muted">Setup</span>
          )}

          <button className="btnGhost" onClick={onReset} title="Alles löschen">
            Reset
          </button>
        </div>
      </div>
    </div>
  );
}

/* ===================== SETUP ===================== */

function SetupCard({ onSave }) {
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState(ROLE_OPTIONS[0]);

  return (
    <div className="card" style={{ maxWidth: 900, width: "100%", margin: "0 auto" }}>
      <div className="h1">
        <span style={{ color: THEME.text }}>Control</span>{" "}
        <span style={{ color: THEME.red }}>A</span>
      </div>
      <p className="muted" style={{ marginTop: 8 }}>
        Einmalig ausfüllen – danach alles manuell pflegen.
      </p>

      <div className="grid2" style={{ marginTop: 14 }}>
        <Field label="Dein Name (optional)">
          <input
            className="input"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="z. B. Markus"
          />
        </Field>

        <Field label="Rolle">
          <select className="select" value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLE_OPTIONS.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </Field>
      </div>

      <button
        className="btnPrimary"
        style={{ width: "100%", marginTop: 14, padding: "14px 16px", borderRadius: 16 }}
        onClick={() => onSave({ displayName: clampStr(displayName), role })}
      >
        App starten
      </button>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div>
      <div style={{ fontSize: 12, color: THEME.muted, fontWeight: 900, marginBottom: 8 }}>
        {label}
      </div>
      {children}
    </div>
  );
}

/* ===================== HEADER ===================== */

function HeaderArea({ clubName, role, team, lowStockCount, injuredCount, upcomingCount, onTeamChange }) {
  return (
    <div className="cardSoft">
      <div className="row">
        <div>
          <div className="h1">
            <span style={{ color: THEME.text }}>Control</span>{" "}
            <span style={{ color: THEME.red }}>A</span>{" "}
            <span style={{ color: THEME.muted, fontWeight: 800 }}>• {clubName}</span>
          </div>

          <div style={{ marginTop: 10, display: "flex", gap: 10, flexWrap: "wrap" }}>
            <span className="pill">{role}</span>
            <span className="pill">{team}</span>

            {upcomingCount > 0 ? (
              <span className="pill pillOk">Termine: {upcomingCount}</span>
            ) : (
              <span className="pill">Keine Termine</span>
            )}
            {lowStockCount > 0 ? (
              <span className="pill pillBad">Material knapp: {lowStockCount}</span>
            ) : (
              <span className="pill pillOk">Material OK</span>
            )}
            {injuredCount > 0 ? (
              <span className="pill pillBad">Verletzt: {injuredCount}</span>
            ) : (
              <span className="pill pillOk">Keine Verletzten</span>
            )}
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <span className="muted" style={{ fontWeight: 900 }}>Team</span>
          <select className="select" value={team} onChange={(e) => onTeamChange(e.target.value)}>
            {TEAMS.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}

/* ===================== NAV ===================== */

function NavRow({ tab, onChange }) {
  return (
    <div className="cardSoft row">
      <div className="muted" style={{ fontWeight: 950 }}>Start / Übersicht</div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <span className="muted" style={{ fontWeight: 900 }}>Bereich:</span>
        <select className="select" value={tab} onChange={(e) => onChange(e.target.value)}>
          <option value="dashboard">Dashboard</option>
          <option value="kalender">Kalender</option>
          <option value="material">Material</option>
          <option value="spieler">Spieler</option>
          <option value="trainings">Trainingsinhalte</option>
          <option value="einstellungen">Einstellungen</option>
        </select>
      </div>
    </div>
  );
}

/* ===================== DASHBOARD ===================== */

function Dashboard({ team, upcoming, lowStock, injured, onGo }) {
  return (
    <div className="cardSoft">
      <div className="row" style={{ marginBottom: 12 }}>
        <div>
          <div className="h2">Dashboard • {team}</div>
          <div className="muted" style={{ marginTop: 4 }}>Übersicht für heute</div>
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button className="btnGhost" onClick={() => onGo("kalender")}>+ Termin</button>
          <button className="btnGhost" onClick={() => onGo("material")}>+ Material</button>
          <button className="btnGhost" onClick={() => onGo("spieler")}>+ Spieler</button>
          <button className="btnGhost" onClick={() => onGo("trainings")}>+ Trainingsinhalt</button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, marginBottom: 14 }}>
        <KpiCard title="Nächste Termine" value={String(upcoming.length)} hint={upcoming.length ? "geplant" : "keine"} tone="blue" onClick={() => onGo("kalender")} icon="📅" />
        <KpiCard title="Material knapp" value={String(lowStock.length)} hint={lowStock.length ? "sofort prüfen" : "alles ok"} tone={lowStock.length ? "red" : "green"} onClick={() => onGo("material")} icon="🧰" />
        <KpiCard title="Verletzte" value={String(injured.length)} hint={injured.length ? "im Blick behalten" : "keine"} tone={injured.length ? "orange" : "green"} onClick={() => onGo("spieler")} icon="🩺" />
      </div>

      <div className="dashMain" style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr", gap: 12 }}>
        <div style={{ border: `1px solid ${THEME.border}`, borderRadius: 18, background: "white", padding: 14 }}>
          <div className="row" style={{ marginBottom: 10 }}>
            <div style={{ fontWeight: 950 }}>Nächste Termine</div>
            <button className="btnGhost" onClick={() => onGo("kalender")}>Öffnen →</button>
          </div>

          {upcoming.length === 0 ? (
            <div className="muted">Noch keine Termine. Lege einen Termin im Kalender an.</div>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {upcoming.map((e) => (
                <div key={e.id} style={{ border: `1px solid ${THEME.border}`, borderRadius: 14, padding: 12, background: "linear-gradient(180deg, rgba(59,130,246,0.08), rgba(255,255,255,1))" }}>
                  <div style={{ fontWeight: 950 }}>{e.title}</div>
                  <div className="muted" style={{ fontSize: 13 }}>
                    {e.date} {e.time ? `• ${e.time}` : ""} {e.location ? `• ${e.location}` : ""}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: "grid", gap: 12 }}>
          <div style={{ border: `1px solid ${THEME.border}`, borderRadius: 18, background: "white", padding: 14 }}>
            <div className="row" style={{ marginBottom: 10 }}>
              <div style={{ fontWeight: 950 }}>Material: Unter Mindestbestand</div>
              <button className="btnGhost" onClick={() => onGo("material")}>Öffnen →</button>
            </div>

            {lowStock.length === 0 ? (
              <div className="muted">Alles im grünen Bereich ✅</div>
            ) : (
              <div style={{ display: "grid", gap: 10 }}>
                {lowStock.slice(0, 4).map((m) => (
                  <div key={m.id} style={{ border: `1px solid rgba(196,0,26,0.20)`, borderRadius: 14, padding: 10, background: "rgba(196,0,26,0.05)" }}>
                    <div style={{ fontWeight: 950 }}>{m.name}</div>
                    <div style={{ color: THEME.red, fontWeight: 800, fontSize: 13 }}>
                      Ist: {m.qty} • Soll: {m.min} {m.unit ? `• ${m.unit}` : ""}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ border: `1px solid ${THEME.border}`, borderRadius: 18, background: "white", padding: 14 }}>
            <div className="row" style={{ marginBottom: 10 }}>
              <div style={{ fontWeight: 950 }}>Spieler: Verletzt</div>
              <button className="btnGhost" onClick={() => onGo("spieler")}>Öffnen →</button>
            </div>

            {injured.length === 0 ? (
              <div className="muted">Keine verletzten Spieler ✅</div>
            ) : (
              <div style={{ display: "grid", gap: 10 }}>
                {injured.slice(0, 4).map((p) => (
                  <div key={p.id} style={{ border: `1px solid rgba(181,71,8,0.25)`, borderRadius: 14, padding: 10, background: "rgba(181,71,8,0.08)" }}>
                    <div style={{ fontWeight: 950 }}>
                      {p.name} {p.position ? <span className="muted">• {p.position}</span> : null}
                    </div>
                    <div style={{ color: "#b54708", fontWeight: 800, fontSize: 13 }}>
                      {p.note ? p.note : "Keine Notiz"}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function KpiCard({ title, value, hint, tone, icon, onClick }) {
  const tones = {
    blue: { bg: "rgba(59,130,246,0.10)", border: "rgba(59,130,246,0.22)", text: "rgba(37,99,235,1)" },
    green: { bg: "rgba(34,197,94,0.10)", border: "rgba(34,197,94,0.22)", text: "rgba(22,163,74,1)" },
    red: { bg: "rgba(239,68,68,0.10)", border: "rgba(239,68,68,0.22)", text: "rgba(220,38,38,1)" },
    orange: { bg: "rgba(245,158,11,0.12)", border: "rgba(245,158,11,0.25)", text: "rgba(180,83,9,1)" },
  };
  const t = tones[tone] || tones.blue;

  return (
    <button onClick={onClick} className="cardSoft" style={{ cursor: "pointer", textAlign: "left", border: `1px solid ${t.border}`, background: `linear-gradient(180deg, ${t.bg}, rgba(255,255,255,1))` }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <div>
          <div className="muted" style={{ fontWeight: 950, fontSize: 12 }}>{title}</div>
          <div style={{ fontWeight: 950, fontSize: 26, marginTop: 6, color: t.text }}>{value}</div>
          <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>{hint}</div>
        </div>
        <div style={{ fontSize: 26 }}>{icon}</div>
      </div>
    </button>
  );
}

/* ===================== MATERIAL ===================== */

function Material({ role, items, onChange }) {
  const editable = role !== ROLES.PHYSIO;

  function update(id, patch) {
    onChange(items.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }

  function addItem() {
    if (!editable) return;
    onChange([{ id: uuid(), name: "Neues Material", qty: 0, min: 0, unit: "Stk" }, ...items]);
  }

  function removeItem(id) {
    if (!editable) return;
    onChange(items.filter((m) => m.id !== id));
  }

  function removeAll() {
    if (!editable) return;
    if (!confirm("Alle Materialien löschen?")) return;
    onChange([]);
  }

  return (
    <div className="cardSoft">
      <div className="row" style={{ marginBottom: 12 }}>
        <div className="h2">Material</div>
        {editable ? (
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button className="btnPrimary" onClick={addItem}>+ Material</button>
            <button className="btnGhost" onClick={removeAll}>Alle löschen</button>
          </div>
        ) : (
          <span className="muted" style={{ fontWeight: 900 }}>Physio: nur lesen</span>
        )}
      </div>

      {items.length === 0 ? <div className="muted">Noch kein Material. Klicke auf „+ Material“.</div> : null}

      <div style={{ display: "grid", gap: 10 }}>
        {items.length > 0 ? (
          <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr", gap: 12, padding: "0 6px", fontSize: 12, color: THEME.muted, fontWeight: 900 }}>
            <div>Material / Name</div>
            <div>Vorhanden (Ist)</div>
            <div>Mindestbestand (Soll)</div>
            <div>Einheit</div>
          </div>
        ) : null}

        {items.map((m) => {
          const ok = Number(m.qty) >= Number(m.min);
          return (
            <div key={m.id} style={{ border: `1px solid ${THEME.border}`, borderRadius: 16, padding: 12, background: ok ? "rgba(2,122,72,0.05)" : "rgba(196,0,26,0.05)" }}>
              <div className="row">
                <div style={{ fontWeight: 950 }}>{m.name}</div>
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  <div style={{ fontWeight: 900, color: ok ? "#027a48" : THEME.red }}>{ok ? "GRÜN" : "ROT"}</div>
                  {editable ? (
                    <button className="btnGhost" onClick={() => removeItem(m.id)} title="Material löschen">Löschen</button>
                  ) : null}
                </div>
              </div>

              <div className="grid2" style={{ gridTemplateColumns: "2fr 1fr 1fr 1fr", marginTop: 10 }}>
                <input className="input" value={m.name} disabled={!editable} onChange={(e) => update(m.id, { name: e.target.value })} placeholder="Materialname" />
                <input className="input" type="number" value={m.qty} disabled={!editable} onChange={(e) => update(m.id, { qty: Number(e.target.value) })} placeholder="Ist" />
                <input className="input" type="number" value={m.min} disabled={!editable} onChange={(e) => update(m.id, { min: Number(e.target.value) })} placeholder="Soll" />
                <input className="input" value={m.unit || "Stk"} disabled={!editable} onChange={(e) => update(m.id, { unit: e.target.value })} placeholder="z.B. Stk" />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ===================== SPIELER ===================== */

function Players({ role, players, onChange }) {
  const canEdit = role !== ROLES.PHYSIO;
  const [newName, setNewName] = useState("");
  const [newPos, setNewPos] = useState("");

  function add() {
    if (!canEdit) return;
    if (!clampStr(newName)) return alert("Bitte Name eingeben.");
    onChange([{ id: uuid(), name: clampStr(newName), position: clampStr(newPos), status: "fit", note: "" }, ...players]);
    setNewName("");
    setNewPos("");
  }

  function update(id, patch) {
    onChange(players.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }

  function removePlayer(id) {
    if (!canEdit) return;
    onChange(players.filter((p) => p.id !== id));
  }

  function removeAll() {
    if (!canEdit) return;
    if (!confirm("Alle Spieler löschen?")) return;
    onChange([]);
  }

  const statusColor = (s) => {
    if (s === "fit") return "#027a48";
    if (s === "angeschlagen") return "#b54708";
    return THEME.red;
  };

  const statusBg = (s) => {
    if (s === "fit") return "rgba(2,122,72,0.05)";
    if (s === "angeschlagen") return "rgba(181,71,8,0.06)";
    return "rgba(196,0,26,0.05)";
  };

  return (
    <div className="cardSoft">
      <div className="row" style={{ marginBottom: 12 }}>
        <div className="h2">Spieler</div>
        {canEdit ? <button className="btnGhost" onClick={removeAll}>Alle löschen</button> : <span className="muted" style={{ fontWeight: 900 }}>Physio: nur lesen</span>}
      </div>

      {canEdit && (
        <div style={{ border: `1px solid ${THEME.border}`, borderRadius: 16, padding: 12, background: "white", marginBottom: 12 }}>
          <div style={{ fontWeight: 950, marginBottom: 10 }}>Neuer Spieler</div>
          <div className="grid2" style={{ gridTemplateColumns: "2fr 1fr auto auto" }}>
            <input className="input" placeholder="Name" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <input className="input" placeholder="Position" value={newPos} onChange={(e) => setNewPos(e.target.value)} />
            <button className="btnPrimary" onClick={add}>Hinzufügen</button>
            <button className="btnGhost" onClick={() => { setNewName(""); setNewPos(""); }}>Eingaben leeren</button>
          </div>
        </div>
      )}

      {players.length === 0 ? <div className="muted">Noch keine Spieler.</div> : null}

      <div style={{ display: "grid", gap: 10 }}>
        {players.map((p) => (
          <div key={p.id} style={{ border: `1px solid ${THEME.border}`, borderRadius: 16, padding: 12, background: statusBg(p.status) }}>
            <div className="row">
              <div style={{ fontWeight: 950 }}>
                {p.name} {p.position ? <span className="muted">• {p.position}</span> : null}
              </div>

              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <select className="select" value={p.status} disabled={!canEdit} onChange={(e) => update(p.id, { status: e.target.value })} style={{ borderColor: `rgba(15,23,42,0.14)`, color: statusColor(p.status) }}>
                  <option value="fit">fit (grün)</option>
                  <option value="angeschlagen">angeschlagen (orange)</option>
                  <option value="verletzt">verletzt (rot)</option>
                </select>

                {canEdit ? (
                  <button className="btnGhost" onClick={() => removePlayer(p.id)} title="Spieler löschen">Löschen</button>
                ) : null}
              </div>
            </div>

            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 12, color: THEME.muted, fontWeight: 900, marginBottom: 6 }}>Notiz</div>
              <input className="input" value={p.note || ""} disabled={!canEdit} onChange={(e) => update(p.id, { note: e.target.value })} placeholder="z. B. Adduktor, Belastung steuern..." />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ===================== TRAININGSINHALTE ===================== */

function Trainings({ role, items, onChange }) {
  const canEdit = role !== ROLES.PHYSIO;

  const today = new Date();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(toISODate(today));
  const [category, setCategory] = useState("Training");
  const [videoUrl, setVideoUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState(null);

  async function add() {
    if (!canEdit) return;
    if (!clampStr(title)) return alert("Bitte Titel eingeben.");

    let videoId = "";
    if (file) {
      videoId = uuid();
      await putVideoBlob(videoId, file);
    }

    const entry = { id: uuid(), title: clampStr(title), date, category: clampStr(category) || "Training", videoUrl: clampStr(videoUrl), videoId, notes: clampStr(notes) };
    onChange([entry, ...items]);

    setTitle("");
    setVideoUrl("");
    setNotes("");
    setFile(null);
  }

  function remove(id) {
    if (!canEdit) return;
    onChange(items.filter((x) => x.id !== id));
  }

  function removeAll() {
    if (!canEdit) return;
    if (!confirm("Alle Trainingsinhalte löschen?")) return;
    onChange([]);
  }

  async function openLocalVideo(videoId) {
    const blob = await getVideoBlob(videoId);
    if (!blob) return alert("Video nicht gefunden (evtl. anderer Browser/Computer).");
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank");
  }

  return (
    <div className="cardSoft">
      <div className="row" style={{ marginBottom: 12 }}>
        <div className="h2">Trainingsinhalte</div>
        {canEdit ? <button className="btnGhost" onClick={removeAll}>Alle löschen</button> : <span className="muted" style={{ fontWeight: 900 }}>Physio: nur lesen</span>}
      </div>

      {canEdit && (
        <div style={{ border: `1px solid ${THEME.border}`, borderRadius: 16, padding: 12, background: "white", marginBottom: 12 }}>
          <div style={{ fontWeight: 950, marginBottom: 10 }}>Neuer Inhalt</div>

          <div className="grid2" style={{ gridTemplateColumns: "2fr 1fr 1fr", alignItems: "center" }}>
            <input className="input" placeholder="Titel (z.B. Pressing, Passformen...)" value={title} onChange={(e) => setTitle(e.target.value)} />
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <input className="input" placeholder="Kategorie (Taktik/Athletik/...)" value={category} onChange={(e) => setCategory(e.target.value)} />
          </div>

          <div style={{ marginTop: 10 }}>
            <input className="input" placeholder="Video-Link (YouTube/Vimeo/Drive/...)" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} />
          </div>

          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 12, color: THEME.muted, fontWeight: 900, marginBottom: 6 }}>
              Oder Video-Datei lokal hochladen (nur dieses Gerät/Browser)
            </div>
            <input className="input" type="file" accept="video/*" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </div>

          <div style={{ marginTop: 10 }}>
            <input className="input" placeholder="Notizen (kurz beschreiben)" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
            <button className="btnPrimary" onClick={add}>Speichern</button>
            <button className="btnGhost" onClick={() => { setTitle(""); setVideoUrl(""); setNotes(""); setFile(null); }}>Eingaben leeren</button>
          </div>
        </div>
      )}

      {items.length === 0 ? <div className="muted">Noch keine Trainingsinhalte eingetragen.</div> : null}

      <div style={{ display: "grid", gap: 10 }}>
        {items.map((x) => (
          <div key={x.id} style={{ border: `1px solid ${THEME.border}`, borderRadius: 16, padding: 12, background: "white" }}>
            <div className="row">
              <div style={{ fontWeight: 950 }}>
                {x.title} <span className="muted">• {x.date} • {x.category || "Training"}</span>
              </div>

              {canEdit ? (
                <button className="btnGhost" onClick={() => remove(x.id)}>Löschen</button>
              ) : null}
            </div>

            {x.notes ? <div className="muted" style={{ marginTop: 6, fontSize: 13 }}>{x.notes}</div> : null}

            <div style={{ marginTop: 8, display: "flex", gap: 10, flexWrap: "wrap" }}>
              {x.videoUrl ? (
                <a href={x.videoUrl} target="_blank" rel="noreferrer" className="btnGhost" style={{ textDecoration: "none", display: "inline-flex" }}>
                  Video-Link öffnen →
                </a>
              ) : null}

              {x.videoId ? (
                <button className="btnGhost" onClick={() => openLocalVideo(x.videoId)}>
                  Lokales Video öffnen →
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ===================== KALENDER (MONATSANSICHT) ===================== */

function CalendarMonth({ role, events, onChange }) {
  const editable = role !== ROLES.PHYSIO;

  const today = new Date();
  const [view, setView] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedDate, setSelectedDate] = useState(() => toISODate(today));

  const [title, setTitle] = useState("");
  const [time, setTime] = useState(pad2(today.getHours()) + ":" + pad2(today.getMinutes()));
  const [location, setLocation] = useState("");

  function monthLabel(d) {
    return d.toLocaleString("de-DE", { month: "long", year: "numeric" });
  }

  function changeMonth(delta) {
    setView((v) => new Date(v.getFullYear(), v.getMonth() + delta, 1));
  }

  function addEvent() {
    if (!editable) return;
    if (!clampStr(title)) return alert("Bitte Titel eingeben.");
    const ev = { id: uuid(), title: clampStr(title), date: selectedDate, time: time || "00:00", location: clampStr(location) };
    onChange([...events, ev]);
    setTitle("");
    setLocation("");
  }

  function removeEvent(id) {
    if (!editable) return;
    onChange(events.filter((e) => e.id !== id));
  }

  function removeAllForDay() {
    if (!editable) return;
    if (!confirm("Alle Termine an diesem Tag löschen?")) return;
    onChange(events.filter((ev) => ev.date !== selectedDate));
  }

  function removeAll() {
    if (!editable) return;
    if (!confirm("Alle Termine (Kalender) löschen?")) return;
    onChange([]);
  }

  const monthDays = buildMonthGrid(view);
  const eventsByDate = groupByDate(events);
  const dayEvents = (eventsByDate[selectedDate] || []).slice().sort((a, b) => (a.time || "").localeCompare(b.time || ""));

  return (
    <div className="cardSoft calWrap">
      <div className="row" style={{ marginBottom: 8 }}>
        <div className="h2">Kalender</div>
        {editable ? <button className="btnGhost" onClick={removeAll}>Alle Termine löschen</button> : <span className="muted" style={{ fontWeight: 900 }}>Physio: nur lesen</span>}
      </div>

      <div className="calHead">
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <button className="btnGhost" onClick={() => changeMonth(-1)}>←</button>
          <div style={{ fontWeight: 950, fontSize: 16, textTransform: "capitalize" }}>{monthLabel(view)}</div>
          <button className="btnGhost" onClick={() => changeMonth(1)}>→</button>
        </div>

        <button
          className="btnGhost"
          onClick={() => {
            const t = new Date();
            setView(new Date(t.getFullYear(), t.getMonth(), 1));
            setSelectedDate(toISODate(t));
          }}
        >
          Heute
        </button>
      </div>

      <div className="calGrid">
        {["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((d) => (
          <div key={d} className="calDow">{d}</div>
        ))}

        {monthDays.map((d) => {
          const iso = d.date;
          const isSel = iso === selectedDate;
          const isToday = iso === toISODate(new Date());
          const list = eventsByDate[iso] || [];

          return (
            <div
              key={iso}
              className={"calCell" + (isSel ? " calSelected" : "")}
              onClick={() => setSelectedDate(iso)}
              title={iso}
              style={{ background: isToday ? "rgba(196,0,26,0.03)" : "white" }}
            >
              <div className={"calNum " + (d.inMonth ? "" : "calMuted")}>{Number(iso.slice(8, 10))}</div>

              {list.length ? (
                <div className="dotRow">
                  <span className="dot" />
                  {list.length > 1 ? <span className="dot dot2" /> : null}
                  {list.length > 2 ? <span className="dot dot3" /> : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="grid2" style={{ gap: 14 }}>
        <div className="card" style={{ boxShadow: "0 10px 30px rgba(15,23,42,0.06)" }}>
          <div style={{ fontWeight: 950, marginBottom: 10 }}>Ausgewählter Tag: {selectedDate}</div>

          {editable ? (
            <>
              <div className="grid2" style={{ gridTemplateColumns: "2fr 1fr 1fr", alignItems: "center" }}>
                <input className="input" placeholder="Titel" value={title} onChange={(e) => setTitle(e.target.value)} />
                <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
                <input className="input" placeholder="Ort" value={location} onChange={(e) => setLocation(e.target.value)} />
              </div>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
                <button className="btnPrimary" onClick={addEvent}>Speichern</button>
                <button className="btnGhost" onClick={() => { setTitle(""); setLocation(""); }}>Eingaben leeren</button>
              </div>

              <div className="muted" style={{ marginTop: 10, fontSize: 12 }}>
                Tipp: Klick im Kalender auf einen Tag, dann Termin hinzufügen.
              </div>
            </>
          ) : (
            <div className="muted">Nur Lesen.</div>
          )}
        </div>

        <div className="card" style={{ boxShadow: "0 10px 30px rgba(15,23,42,0.06)" }}>
          <div className="row" style={{ marginBottom: 10 }}>
            <div style={{ fontWeight: 950 }}>Termine am {selectedDate}</div>
            {editable ? (
              <button className="btnGhost" onClick={removeAllForDay}>Alle löschen</button>
            ) : null}
          </div>

          {dayEvents.length === 0 ? <div className="muted">Keine Termine.</div> : null}

          <div style={{ display: "grid", gap: 10 }}>
            {dayEvents.map((e) => (
              <div key={e.id} style={{ border: `1px solid ${THEME.border}`, borderRadius: 14, padding: 10, background: "white" }}>
                <div className="row">
                  <div style={{ fontWeight: 950 }}>
                    {e.time ? `${e.time} • ` : ""}{e.title}
                  </div>
                  {editable ? (
                    <button className="btnGhost" onClick={() => removeEvent(e.id)}>Löschen</button>
                  ) : null}
                </div>
                {e.location ? <div className="muted" style={{ fontSize: 13 }}>Ort: {e.location}</div> : null}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function buildMonthGrid(firstOfMonth) {
  const year = firstOfMonth.getFullYear();
  const month = firstOfMonth.getMonth();

  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);

  const dow = (firstDay.getDay() + 6) % 7; // Monday start
  const start = new Date(year, month, 1 - dow);

  const days = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const iso = toISODate(d);
    days.push({ date: iso, inMonth: d.getMonth() === month && d <= lastDay && d >= firstDay });
  }
  return days;
}

function groupByDate(events) {
  const map = {};
  for (const e of events) {
    const key = e.date || "";
    if (!key) continue;
    if (!map[key]) map[key] = [];
    map[key].push(e);
  }
  return map;
}

/* ===================== SETTINGS ===================== */

function Settings({ state, onSave, onReset }) {
  const [clubName, setClubName] = useState(state.clubName || "Mein Verein");
  const [displayName, setDisplayName] = useState(state.profile?.displayName || "");
  const [role, setRole] = useState(state.profile?.role || ROLE_OPTIONS[0]);

  async function handleImport(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await readFileAsText(file);
      const parsed = JSON.parse(text);

      const next = {
        ...initialState(),
        ...parsed,
        material: parsed.material || { U17: [], U19: [] },
        calendar: parsed.calendar || { U17: [], U19: [] },
        players: parsed.players || { U17: [], U19: [] },
        trainings: parsed.trainings || { U17: [], U19: [] },
      };

      onSave(next);
      alert("Import erfolgreich ✅");
    } catch {
      alert("Import fehlgeschlagen. Bitte eine gültige JSON-Datei auswählen.");
    } finally {
      e.target.value = "";
    }
  }

  function handleExport() {
    const filename = `control-a-backup_${new Date().toISOString().slice(0, 10)}.json`;
    downloadJSON(filename, state);
  }

  return (
    <div className="cardSoft">
      <div className="row" style={{ marginBottom: 12 }}>
        <div className="h2">Einstellungen</div>
        <button className="btnGhost" onClick={onReset} title="Alles löschen">
          Reset (alles löschen)
        </button>
      </div>

      <div className="grid2">
        <div>
          <div style={{ fontSize: 12, color: THEME.muted, fontWeight: 900, marginBottom: 8 }}>Verein / Unternehmen</div>
          <input className="input" value={clubName} onChange={(e) => setClubName(e.target.value)} />
        </div>

        <div>
          <div style={{ fontSize: 12, color: THEME.muted, fontWeight: 900, marginBottom: 8 }}>Position</div>
          <select className="select" value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLE_OPTIONS.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </div>
      </div>

      <div style={{ marginTop: 12 }}>
        <div style={{ fontSize: 12, color: THEME.muted, fontWeight: 900, marginBottom: 8 }}>Dein Name</div>
        <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="optional" />
      </div>

      <button
        className="btnPrimary"
        style={{ marginTop: 14, width: "100%", padding: "12px 16px", borderRadius: 16 }}
        onClick={() =>
          onSave({
            ...state,
            clubName: clampStr(clubName) ? clampStr(clubName) : state.clubName,
            profile: { ...state.profile, displayName: clampStr(displayName), role },
          })
        }
      >
        Speichern
      </button>

      <div style={{ marginTop: 14, borderTop: `1px solid ${THEME.border}`, paddingTop: 14, display: "grid", gap: 10 }}>
        <div style={{ fontWeight: 950 }}>Backup</div>

        <button className="btnGhost" onClick={handleExport}>
          Daten exportieren (JSON)
        </button>

        <label className="btnGhost" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
          Daten importieren (JSON)
          <input type="file" accept="application/json" onChange={handleImport} style={{ display: "none" }} />
        </label>

        <div className="muted" style={{ fontSize: 12 }}>
          Tipp: Exportiere regelmäßig ein Backup, bevor du größere Änderungen machst.
        </div>
      </div>

      <div className="muted" style={{ marginTop: 12, fontSize: 12 }}>
        Hinweis: Physio kann nur lesen.
      </div>
    </div>
  );
}