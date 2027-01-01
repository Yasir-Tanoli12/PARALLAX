import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Provider, useSelector, useDispatch } from "react-redux";
import { configureStore, createSlice } from "@reduxjs/toolkit";
import {
  HashRouter,
  Routes,
  Route,
  NavLink,
  useLocation,
  useNavigate,
} from "react-router-dom";
import "./style.css";
const letters = ["A", "B", "C", "D"],
  screenNames = ["East", "West", "Roof", "Salt wall"],
  roleText = {
    director: "Director • choreography",
    operator: "Operator • playback",
    critic: "Critic • publication",
  };
const slice = createSlice({
  name: "studio",
  initialState: {
    token: "",
    role: "director",
    show: null,
    events: [],
    defaultScore: null,
    busy: false,
    feedback: "",
    status: "offline",
    preview: null,
    plan: null,
    target: "",
    outcome: -1,
    selectedCube: null,
  },
  reducers: { patch: (s, a) => Object.assign(s, a.payload) },
});
const store = configureStore({ reducer: slice.reducer });
const patch = (s) => {
  store.dispatch(slice.actions.patch(s));
};
const api = async (path, body, token = store.getState().token) => {
  const response = await fetch("/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response
    .json()
    .catch(() => ({ message: "Service unavailable" }));
  if (response.status === 401 && token)
    patch({
      status: "expired",
      token: "",
      feedback: "Session expired. Sign in again.",
    });
  if (!response.ok)
    throw Object.assign(
      Error(
        Array.isArray(data.message)
          ? data.message.join(" · ")
          : data.message || response.status,
      ),
      { status: response.status },
    );
  return data;
};
const run = async (fn) => {
  patch({ busy: true, feedback: "", status: "pending" });
  try {
    await fn();
    patch({ status: "accepted" });
  } catch (e) {
    patch({
      feedback: e.message,
      status: e.status === 401 ? "expired" : e.status ? "refused" : "offline",
    });
  } finally {
    patch({ busy: false });
  }
};
const fmt = (n) => new Intl.NumberFormat().format(n ?? 0),
  pair = (p) => (p ? fmt(p[0]) + " E / " + fmt(p[1]) + " L" : "—");
const cellCoords = (n) => [n % 3, Math.floor(n / 3) % 3, Math.floor(n / 9)];
const rays = (cells, screen) =>
  cells.map((n, i) => {
    const [x, y, z] = cellCoords(n);
    return {
      label: letters[i],
      pixel: [x + 3 * z, y + 3 * z, x + 3 * y, x + y + 5 * z][screen],
    };
  });
const download = (filename, value) => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
};
function Grid({
  name,
  screen,
  pixels = [],
  width,
  height,
  rays: responsible = [],
  ghost = [],
  wall,
  selectedCube,
  onPixel,
}) {
  return (
    <section className="screen">
      <header>
        <h3>{name}</h3>
        <span>
          {width} × {height}
        </span>
      </header>
      <div
        className="screen-grid"
        style={{ gridTemplateColumns: `repeat(${width},1fr)` }}
      >
        {Array.from({ length: width * height }, (_, i) => {
          const dark = pixels.includes(i),
            r = responsible[i] || [],
            selected =
              selectedCube != null && r.includes(letters[selectedCube]),
            persist = wall?.persistent.includes(i),
            both = wall?.both.includes(i);
          return (
            <button
              key={i}
              className={[
                "pixel",
                dark ? "dark" : "",
                ghost.includes(i) ? "cue" : "",
                selected ? "selected" : "",
                persist ? "persist" : "",
                both ? "both" : "",
              ].join(" ")}
              onClick={() => onPixel?.(name, i, r)}
              title={`Pixel ${i}${r.length ? ": " + r.join(", ") : ""}`}
              aria-label={`${name} pixel ${i}, ${dark ? "dark" : "light"}${r.length ? ", cubes " + r.join(", ") : ""}`}
            >
              <span>{i}</span>
              {dark && <b>{r.join("·") || "•"}</b>}
            </button>
          );
        })}
      </div>
    </section>
  );
}
function Tower({ cells, blocked, selected, onSelect, pending = [] }) {
  return (
    <div className="tower">
      <div className="tower-guide">
        <span>z ↑</span>
        <span>Lower and upper lattice · labelled cubes</span>
      </div>
      <div className="lattice">
        {[1, 0].map((z) => (
          <div key={z} className={"layer layer-" + z}>
            <div className="layer-label">LEVEL {z}</div>
            <div className="layer-grid">
              {Array.from({ length: 9 }, (_, i) => {
                const n = i + 9 * z,
                  j = cells.indexOf(n),
                  p = pending.indexOf(n);
                return (
                  <button
                    aria-label={
                      j >= 0 ? `Cube ${letters[j]} cell ${n}` : `Cell ${n}`
                    }
                    title={j >= 0 ? `Cube ${letters[j]}` : `Cell ${n}`}
                    key={n}
                    className={`tile ${blocked.includes(n) ? "blocked" : ""} ${p >= 0 && p !== j ? "planned" : ""}`}
                    onClick={() => j >= 0 && onSelect(j)}
                  >
                    <small>{n}</small>
                    {j >= 0 && (
                      <span
                        className={`cube cube-${j} ${selected === j ? "focus" : ""}`}
                      >
                        {letters[j]}
                      </span>
                    )}
                    {p >= 0 && p !== j && (
                      <b className="planned-label">{letters[p]}→</b>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="cube-key">
        {cells.map((n, i) => (
          <button
            key={i}
            className={selected === i ? "active-cube" : ""}
            onClick={() => onSelect(i)}
          >
            <i className={"swatch c" + i} />
            {letters[i]} <strong>{n}</strong>
          </button>
        ))}
      </div>
    </div>
  );
}
function Login({ id }) {
  const { role, busy, feedback } = useSelector((s) => s);
  const [pass, setPass] = useState(""),
    [show, setShow] = useState(id);
  const nav = useNavigate();
  return (
    <div className="login-shell">
      <div className="login-mark">
        <span className="wordmark">
          <i /> PARALLAX
        </span>
        <div className="login-visual">
          <Tower
            cells={[0, 2, 16]}
            blocked={[4, 9]}
            selected={null}
            onSelect={() => {}}
          />
        </div>
        <div>
          <p className="eyebrow">FESTIVAL OF THREE HORIZONS</p>
          <h1>
            One sculpture.
            <br />
            Four shadows.
          </h1>
          <p>
            Rehearse a performance, examine every outcome, and certify what the
            wall remembers.
          </p>
        </div>
      </div>
      <main className="login-pane">
        <span className="wordmark">
          <i /> PARALLAX
        </span>
        <p className="eyebrow">STUDIO ACCESS</p>
        <h2>Enter your desk</h2>
        <p className="muted">Choose your role and a shared show identifier.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const r = await api("login", { name: role, password: pass }, "");
              patch({ token: r.token, role: r.role, show: null });
              setPass("");
              nav("/stage?show=" + encodeURIComponent(show));
            });
          }}
        >
          <label>
            Desk
            <select
              value={role}
              onChange={(e) => patch({ role: e.target.value })}
            >
              {Object.keys(roleText).map((x) => (
                <option value={x} key={x}>
                  {roleText[x]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Access phrase
            <input
              required
              type="password"
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              autoComplete="current-password"
            />
          </label>
          <label>
            Show identifier
            <input
              required
              value={show}
              onChange={(e) => setShow(e.target.value)}
              pattern="[a-z0-9-]{1,40}"
              maxLength={40}
            />
          </label>
          <button className="primary wide" disabled={busy}>
            {busy ? "Signing in…" : "Enter studio →"}
          </button>
          <p role="alert" className="error">
            {feedback}
          </p>
        </form>
      </main>
    </div>
  );
}
function App() {
  const loc = useLocation(),
    nav = useNavigate(),
    params = new URLSearchParams(loc.search),
    id = params.get("show") || "night",
    at = params.has("at") ? Number(params.get("at")) : null;
  const {
    token,
    show: s,
    role,
    events,
    busy,
    feedback,
    status,
    defaultScore,
  } = useSelector((s) => s);
  const path = "api/show/" + id,
    query = at === null ? "" : "?at=" + at;
  const route = (name, cut = at, show = id) =>
    "/" +
    name +
    "?show=" +
    encodeURIComponent(show) +
    (cut === null ? "" : "&at=" + cut);
  const refresh = async (valid = () => true) => {
    const [show, events, defaultScore] = await Promise.all([
      api(path + query),
      api(path + "/events"),
      api("api/score"),
    ]);
    if (valid())
      patch({
        show,
        events,
        defaultScore,
        status: "accepted",
        loadedShow: id,
        loadedAt: at,
      });
  };
  useEffect(() => {
    if (!token) return;
    let active = true;
    const get = () =>
      refresh(() => active).catch((e) => {
        if (active)
          patch({
            feedback: e.message,
            status: e.status ? "refused" : "offline",
          });
      });
    get();
    const timer = setInterval(get, 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [token, id, at]);
  useEffect(
    () => patch({ preview: null, plan: null, selectedCube: null, target: "" }),
    [id, at],
  );
  if (!token) return <Login id={id} />;
  if (
    !s ||
    !defaultScore ||
    store.getState().loadedShow !== id ||
    store.getState().loadedAt !== at
  )
    return (
      <main className="loading">
        <div className="spinner" />
        Opening studio…<p>{feedback}</p>
      </main>
    );
  const score = s.scoreData || defaultScore;
  const commit = (action, extra = {}) =>
    run(async () => {
      await api(path, {
        action,
        key: crypto.randomUUID(),
        version: s.version,
        ...extra,
      });
      patch({ preview: null, plan: null, target: "" });
      await refresh();
    });
  const selectVersion = (v) => nav(route(loc.pathname.slice(1) || "stage", v));
  const context = {
    s,
    score,
    id,
    at,
    path,
    role,
    events,
    commit,
    selectVersion,
    route,
    nav,
    refresh,
  };
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="wordmark">
          <i /> PARALLAX <small>04</small>
        </div>
        <div className="studio-id">
          <span>PRODUCTION</span>
          <strong>{score.title}</strong>
          <small>{id}</small>
        </div>
        <nav>
          {[
            ["stage", "▦", "Stage console"],
            ["score", "◫", "Score editor"],
            ["policy", "◇", "Policy & proof"],
            ["journal", "≡", "Journal"],
          ].map(([name, icon, label]) => (
            <NavLink key={name} to={route(name)}>
              <span>{icon}</span>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="avatar">{role[0].toUpperCase()}</div>
          <div>
            <strong>{role}</strong>
            <small>Independent desk</small>
          </div>
          <button
            onClick={() =>
              run(async () => {
                await api("api/logout", {});
                patch({ token: "", show: null, events: [] });
              })
            }
            title="Sign out"
          >
            ↗
          </button>
        </div>
      </aside>
      <main className="workspace">
        <header className="topbar">
          <div>
            <span className="breadcrumb">
              Studio / {loc.pathname.slice(1) || "stage"}
            </span>
            <h1>{score.title}</h1>
          </div>
          <div className="top-actions">
            <span className={"status " + status}>
              <i />
              {status === "accepted" ? "Connected" : status}
            </span>
            <input
              aria-label="Show identifier"
              value={id}
              onChange={(e) => {
                if (/^[a-z0-9-]{1,40}$/.test(e.target.value))
                  nav(
                    route(
                      loc.pathname.slice(1) || "stage",
                      null,
                      e.target.value,
                    ),
                  );
              }}
            />
            <select
              aria-label="Decision version"
              value={at ?? ""}
              onChange={(e) =>
                selectVersion(
                  e.target.value === "" ? null : Number(e.target.value),
                )
              }
            >
              <option value="">Live</option>
              {[0, ...events.map((e) => e.version)].map((v) => (
                <option key={v} value={v}>
                  Version {v}
                </option>
              ))}
            </select>
          </div>
        </header>
        {at !== null && (
          <div className="notice">
            Historical view · version {at} · read-only{" "}
            <button onClick={() => selectVersion(null)}>Return to live</button>
          </div>
        )}
        {feedback && (
          <div className="notice warning" role="alert">
            {feedback}
          </div>
        )}
        <Routes>
          <Route path="/stage" element={<Stage {...context} />} />
          <Route
            path="/score"
            element={<ScoreEditor key={id} {...context} />}
          />
          <Route path="/policy" element={<Policy key={id} {...context} />} />
          <Route path="/journal" element={<Journal {...context} />} />
          <Route path="*" element={<Stage {...context} />} />
        </Routes>
        <footer>
          PARALLAX · Score {s.scoreId?.slice(0, 10)} · Model{" "}
          {s.modelData?.version || defaultScore.model?.version} · Version{" "}
          {s.version}
        </footer>
      </main>
    </div>
  );
}
function Stage({ s, score, role, at, path, events, commit, selectVersion }) {
  const { busy, target, outcome, preview, plan, selectedCube } = useSelector(
    (x) => x,
  );
  const [ray, setRay] = useState(null),
    [replay, setReplay] = useState(false);
  useEffect(() => {
    if (!replay) return;
    const timer = setInterval(() => {
      const n = s.version + 1;
      if (n <= events.length) selectVersion(n);
      else setReplay(false);
    }, 900);
    return () => clearInterval(timer);
  }, [replay, s.version, events.length]);
  const move = () => target.trim().split(/[ ,]+/).filter(Boolean).map(Number);
  const can = at === null && !busy,
    select = (i) => patch({ selectedCube: selectedCube === i ? null : i });
  const projected = s.masks,
    wall = s.wall;
  return (
    <>
      <div className="stat-strip">
        <div>
          <small>PHASE</small>
          <strong>{s.phase}</strong>
        </div>
        <div>
          <small>BEAT</small>
          <strong>
            {s.tick}
            <em> / {score.haze.length}</em>
          </strong>
        </div>
        <div>
          <small>ENERGY</small>
          <strong>{fmt(s.energy)}</strong>
        </div>
        <div>
          <small>VISIBILITY LOSS</small>
          <strong>{fmt(s.loss)}</strong>
        </div>
        <div>
          <small>STALL</small>
          <strong>{s.fault ? "Used" : "Available"}</strong>
        </div>
      </div>
      <div className="stage-layout">
        <section className="panel stage-panel">
          <div className="panel-head">
            <div>
              <p className="eyebrow">LATTICE / ACTUAL STATE</p>
              <h2>Performance stage</h2>
            </div>
            <span className="tag">Version {s.version}</span>
          </div>
          <Tower
            cells={s.cells}
            blocked={score.blocked}
            selected={selectedCube}
            onSelect={select}
            pending={s.pending}
          />
          <div className="timeline">
            <div className="section-heading">
              <strong>Beat timeline</strong>
              <div>
                <button
                  className="outline"
                  onClick={() => selectVersion(Math.max(0, s.version - 1))}
                >
                  ‹
                </button>
                <button
                  className="outline"
                  onClick={() =>
                    selectVersion(Math.min(events.length, s.version + 1))
                  }
                >
                  ›
                </button>
                <button
                  className="outline"
                  onClick={() => {
                    if (!replay) selectVersion(0);
                    setReplay(!replay);
                  }}
                >
                  {replay ? "Pause" : "Replay"}
                </button>
              </div>
            </div>
            <div className="beats">
              {Array.from({ length: score.haze.length + 1 }, (_, i) => (
                <button
                  key={i}
                  className={
                    (i === s.tick ? "current " : "") +
                    (i <= s.tick ? "done" : "")
                  }
                  onClick={() => {
                    let rows = events.filter((e) => e.snapshot.tick === i);
                    if (i === 0) selectVersion(0);
                    else if (rows.length) selectVersion(rows[0].version);
                  }}
                >
                  <span>{i === 0 ? "•" : i}</span>
                  <small>
                    {score.cues.some((c) => c.tick === i)
                      ? "CUE"
                      : i === 0
                        ? "HOME"
                        : ""}
                  </small>
                </button>
              ))}
            </div>
          </div>
        </section>
        <section className="panel desk">
          <div className="panel-head">
            <div>
              <p className="eyebrow">CONTROL DESK</p>
              <h2>{role[0].toUpperCase() + role.slice(1)}</h2>
            </div>
            <span className="tag">{at !== null ? "History" : s.phase}</span>
          </div>
          {s.phase === "Dark" && (
            <>
              <p>Validate the score and open a certified production.</p>
              {role === "director" ? (
                <button
                  className="primary wide"
                  disabled={!can}
                  onClick={() => commit("open")}
                >
                  Open show
                </button>
              ) : (
                <p className="muted">Waiting for director.</p>
              )}
            </>
          )}
          {s.phase === "Live" && s.tick < score.haze.length && (
            <>
              <label>
                Target cells · {letters.slice(0, s.cells.length).join(", ")}
                <input
                  value={target}
                  placeholder={s.cells.join(", ")}
                  onChange={(e) => patch({ target: e.target.value })}
                />
              </label>
              <label>
                Preview outcome
                <select
                  value={outcome}
                  onChange={(e) => patch({ outcome: +e.target.value })}
                >
                  <option value={-1}>Full execution</option>
                  {letters.slice(0, s.cells.length).map((l, i) => (
                    <option key={l} value={i} disabled={s.fault}>
                      Stall {l}
                    </option>
                  ))}
                </select>
              </label>
              <div className="buttons">
                <button
                  className="outline"
                  disabled={busy}
                  onClick={() =>
                    run(async () =>
                      patch({
                        plan: await api(
                          path + "/plan" + (at === null ? "" : "?at=" + at),
                        ),
                      }),
                    )
                  }
                >
                  Calculate policy
                </button>
                <button
                  className="outline"
                  disabled={busy}
                  onClick={() =>
                    run(async () =>
                      patch({
                        preview: await api(path + "/check", {
                          target: move(),
                          stall: outcome,
                          ...(at === null ? {} : { at }),
                        }),
                      }),
                    )
                  }
                >
                  Private preview
                </button>
              </div>
              {plan && (
                <div className="suggestion">
                  <small>GUARANTEED TARGET</small>
                  <strong>
                    {plan.plan?.target.join(" · ") || "No policy"}
                  </strong>
                  <p>
                    {pair(plan.plan?.value)} · {fmt(plan.counts?.after)}/
                    {fmt(plan.counts?.before)} admissible
                  </p>
                  {plan.plan && (
                    <button
                      className="outline wide"
                      onClick={() =>
                        patch({ target: plan.plan.target.join(", ") })
                      }
                    >
                      Use recommendation
                    </button>
                  )}
                </div>
              )}
              {role === "director" && (
                <button
                  className="primary wide"
                  disabled={!can}
                  onClick={() => commit("queue", { target: move() })}
                >
                  Queue instruction →
                </button>
              )}
            </>
          )}
          {s.phase === "Pending" && (
            <>
              <p>Reserved target</p>
              <div className="pending-cells">
                {s.pending.map((n, i) => (
                  <span key={i}>
                    {letters[i]}
                    <strong>{n}</strong>
                  </span>
                ))}
              </div>
              {role === "operator" ? (
                <>
                  <button
                    className="primary wide"
                    disabled={!can}
                    onClick={() => commit("record", { stall: -1 })}
                  >
                    Confirm full execution
                  </button>
                  {s.pending.map((n, i) =>
                    n !== s.cells[i] && !s.fault ? (
                      <button
                        className="outline wide"
                        key={i}
                        disabled={!can}
                        onClick={() => commit("record", { stall: i })}
                      >
                        Record stall {letters[i]}
                      </button>
                    ) : null,
                  )}
                </>
              ) : (
                <p className="muted">
                  Operator must record the receipt from their own desk.
                </p>
              )}
            </>
          )}
          {s.tick === score.haze.length &&
            s.phase === "Live" &&
            role === "director" && (
              <button
                className="primary wide"
                disabled={!can}
                onClick={() => commit("submit")}
              >
                Submit for review
              </button>
            )}
          {s.phase === "Review" && (
            <>
              <p>
                All beats recorded.{" "}
                {s.preferred
                  ? "Preferred policy followed."
                  : "Valid alternate policy."}
              </p>
              {role === "critic" && (
                <button
                  className="primary wide"
                  disabled={!can}
                  onClick={() => commit("publish")}
                >
                  Verify & publish
                </button>
              )}
            </>
          )}
          {s.phase === "Published" && (
            <div className="success">
              <strong>✓ Published</strong>
              <p>Immutable performance record.</p>
            </div>
          )}
          <div className="desk-bottom">
            <strong>Home pose</strong>
            <span>{score.home.join(" · ")}</span>
            <strong>Next cue</strong>
            <span>{s.next?.tick ?? "Curtain"}</span>
            <strong>Seal</strong>
            <span>{score.seal.join(" · ")}</span>
          </div>
        </section>
      </div>
      <div className="panel projections">
        <div className="panel-head">
          <div>
            <p className="eyebrow">AUDIENCE PERSPECTIVES</p>
            <h2>Four simultaneous shadows</h2>
          </div>
          <div className="legend">
            <i /> fresh <i className="persist" /> persisted{" "}
            <i className="both" /> both
          </div>
        </div>
        <div className="screen-row">
          {projected.map((p, i) => (
            <Grid
              key={i}
              name={screenNames[i]}
              screen={i}
              pixels={i === 3 ? wall.visible : p}
              width={i === 3 ? 5 : 3}
              height={i === 2 ? 3 : 2}
              rays={
                i === 3
                  ? wall.currentRays.map((r, j) => [
                      ...new Set([...r, ...wall.previousRays[j]]),
                    ])
                  : s.rays[i]
              }
              wall={i === 3 ? wall : null}
              ghost={i === 3 ? score.seal : s.next?.masks[i] || []}
              selectedCube={selectedCube}
              onPixel={(name, pixel, r) => setRay({ name, pixel, r })}
            />
          ))}
        </div>
        <div className="detail-line">
          <div>
            <strong>
              {ray ? `${ray.name} pixel ${ray.pixel}` : "Ray inspector"}
            </strong>
            <p>
              {ray
                ? ray.r.length
                  ? ray.r.join(", ") + " cast this ray"
                  : "No cube casts this ray."
                : "Select a pixel to locate its contributing cubes."}
            </p>
          </div>
          <div>
            <strong>
              {selectedCube !== null
                ? "Removal preview · cube " + letters[selectedCube]
                : "Cube explorer"}
            </strong>
            <p>
              {selectedCube !== null
                ? screenNames
                    .map(
                      (n, i) =>
                        n +
                        ": " +
                        [
                          ...new Set([
                            ...rays(s.cells, i)
                              .filter((r) => r.label !== letters[selectedCube])
                              .map((r) => r.pixel),
                            ...(i === 3 ? wall.prior : []),
                          ]),
                        ]
                          .sort((a, b) => a - b)
                          .join(","),
                    )
                    .join("  |  ")
                : "Select a labelled cube to see its contribution on every screen."}
            </p>
          </div>
          <div>
            <strong>Seal status</strong>
            <p className={wall.breach ? "error" : "ok"}>
              {wall.breach ? "Breach detected" : "No breach"}
            </p>
          </div>
        </div>
      </div>
      {preview && (
        <section className="panel preview">
          <div className="panel-head">
            <div>
              <p className="eyebrow">PRIVATE · DOES NOT ADVANCE LIVE</p>
              <h2>Preview receipt</h2>
            </div>
            <button
              className="outline"
              onClick={() => patch({ preview: null })}
            >
              Close
            </button>
          </div>
          <p className={preview.reason ? "error" : "ok"}>
            {preview.reason || "Legal outcome; private preview only"}
          </p>
          <p>
            Target: {preview.target.join(" · ")} → Actual:{" "}
            {preview.cells.join(" · ")} ·{" "}
            {preview.stall === -1
              ? "Full execution"
              : "Stall " + letters[preview.stall]}
          </p>
          {preview.wall && (
            <div className="screen-row">
              {preview.projections.map((p, i) => (
                <Grid
                  key={i}
                  name={screenNames[i]}
                  pixels={i === 3 ? preview.wall.visible : p}
                  width={i === 3 ? 5 : 3}
                  height={i === 2 ? 3 : 2}
                  wall={i === 3 ? preview.wall : null}
                />
              ))}
            </div>
          )}
          <p>
            {preview.immediate && pair(preview.immediate)} · Probability{" "}
            {preview.probability?.toFixed(4)}
          </p>
          <pre>{JSON.stringify(preview.differences, null, 2)}</pre>
        </section>
      )}
    </>
  );
}
function ScoreEditor({ s, score, role, id, nav }) {
  const { busy } = useSelector((x) => x);
  const [raw, setRaw] = useState(JSON.stringify(score, null, 2)),
    [result, setResult] = useState(null),
    [proposal, setProposal] = useState(null),
    [experiment, setExperiment] = useState(null),
    [newId, setNewId] = useState(id.slice(0, 31) + "-revision");
  const parse = () => JSON.parse(raw);
  return (
    <>
      <div className="page-head">
        <h2>Score workshop</h2>
        <p>
          Analyse an immutable copy of the current score. Edits create a
          separate production.
        </p>
      </div>
      <div className="two-col">
        <section className="panel">
          <h3>Score JSON</h3>
          <textarea
            className="code"
            aria-label="Score JSON"
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              setResult(null);
              setProposal(null);
            }}
          />
          <div className="buttons">
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                run(async () =>
                  setResult(await api("api/score/analyse", { score: parse() })),
                )
              }
            >
              Analyse score
            </button>
            <button
              className="outline"
              disabled={busy}
              onClick={() =>
                run(async () =>
                  setProposal(await api("api/score/edits", { score: parse() })),
                )
              }
            >
              Minimum concession
            </button>
          </div>
          <button
            className="text-button"
            onClick={() => {
              const r = structuredClone(score);
              r.cues[0].tick = 1;
              setRaw(JSON.stringify(r, null, 2));
              setResult(null);
              setProposal(null);
            }}
          >
            Create matinee challenge
          </button>
        </section>
        <section className="panel">
          <h3>Council evidence</h3>
          {result ? (
            <>
              <p className={result.guaranteed.plan ? "ok" : "error"}>
                {result.guaranteed.plan
                  ? "Guaranteed choreography exists"
                  : "No guaranteed performance"}
              </p>
              <p>
                Uninterrupted:{" "}
                {result.uninterrupted ? "possible" : "impossible"} ·{" "}
                {pair(result.guaranteed.plan?.value)}
              </p>
              <table>
                <thead>
                  <tr>
                    <th>Beat</th>
                    <th>Occupied sets</th>
                    <th>Label assignments</th>
                  </tr>
                </thead>
                <tbody>
                  {result.placements.map((r) => (
                    <tr key={r.tick}>
                      <td>{r.tick}</td>
                      <td>{r.occupiedCount}</td>
                      <td>{r.assignmentCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <p className="muted">
              Analyse a score to compare static placements and guaranteed
              feasibility.
            </p>
          )}
          {proposal && (
            <>
              <h3>Minimum concession</h3>
              <p>
                {proposal.proposal
                  ? `${proposal.edits.length} pixel edits · ${pair(proposal.guarantee)}`
                  : proposal.reason}
              </p>
              {proposal.edits?.map(([t, i, p]) => (
                <div className="edit-row" key={t + ":" + i + ":" + p}>
                  Beat {t} · {screenNames[i]} · toggle pixel {p}{" "}
                  <small>
                    {parse()
                      .cues.find((c) => c.tick === t)
                      .masks[i].includes(p)
                      ? "remove"
                      : "add"}
                  </small>
                </div>
              ))}
              {proposal.proposal && (
                <>
                  <label>
                    New show identifier
                    <input
                      value={newId}
                      onChange={(e) => setNewId(e.target.value)}
                    />
                  </label>
                  <button
                    className="primary"
                    disabled={busy || role !== "director"}
                    onClick={() =>
                      run(async () => {
                        await api("api/show/" + newId, {
                          action: "open",
                          key: crypto.randomUUID(),
                          version: 0,
                          score: proposal.proposal,
                          parentScore: parse(),
                          ...(s.version > 0 ? { parent: id } : {}),
                        });
                        nav("/stage?show=" + newId);
                      })
                    }
                  >
                    Accept revision and open
                  </button>
                  <button
                    className="outline"
                    onClick={() => download("score-revision.json", proposal)}
                  >
                    Export proposal
                  </button>
                </>
              )}
            </>
          )}
        </section>
      </div>
      <section className="panel">
        <div className="panel-head">
          <div>
            <p className="eyebrow">PRIVATE EXPERIMENT</p>
            <h2>The Caretaker’s photograph</h2>
          </div>
          <button
            className="outline"
            onClick={() =>
              run(async () => setExperiment(await api("api/experiment")))
            }
          >
            Run experiment
          </button>
        </div>
        {experiment && (
          <>
            <p>
              A moves from cell 0 to 3; the wall keeps the previous exposure.
              The receipt tells us whether the move actually happened.
            </p>
            <div className="screen-row">
              {[
                ["Opening", experiment.full.wall.prior],
                ["Actual frame", experiment.full.wall.fresh],
                ["Retained exposure", experiment.full.wall.visible],
                ["Stall A exposure", experiment.stallA.wall.visible],
              ].map(([n, p]) => (
                <Grid
                  key={n}
                  name={n}
                  pixels={p}
                  width={5}
                  height={2}
                  ghost={experiment.seal}
                />
              ))}
            </div>
            <p>
              Full execution:{" "}
              <strong>
                {experiment.full.wall.breach ? "seal breach" : "no breach"}
              </strong>{" "}
              · Stall A:{" "}
              <strong>
                {experiment.stallA.wall.breach ? "seal breach" : "no breach"}
              </strong>
            </p>
          </>
        )}
      </section>
    </>
  );
}
function Policy({ s, path, id, at }) {
  const { busy, plan } = useSelector((x) => x);
  const [cert, setCert] = useState(null),
    [node, setNode] = useState(null),
    [branch, setBranch] = useState(null),
    [analysis, setAnalysis] = useState(null);
  const query = at === null ? "" : "?at=" + at,
    entry = cert?.entries[node];
  return (
    <>
      <div className="page-head">
        <h2>Policy & proof</h2>
        <p>
          Exact worst-outcome costs, all permitted branches, and reproducible
          certificates.
        </p>
      </div>
      <div className="buttons">
        <button
          className="primary"
          disabled={busy}
          onClick={() =>
            run(async () => patch({ plan: await api(path + "/plan" + query) }))
          }
        >
          Calculate for this version
        </button>
        <button
          className="outline"
          disabled={busy}
          onClick={() =>
            run(async () => setAnalysis(await api(path + "/analysis" + query)))
          }
        >
          Compare greedy
        </button>
        <button
          className="outline"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const c = await api(path + "/certificate");
              setCert(c);
              setNode(c.root);
            })
          }
        >
          Build opening certificate
        </button>
      </div>
      {plan && (
        <section className="panel">
          <h3>Policy at version {plan.version}</h3>
          {plan.plan ? (
            <>
              <div className="policy-summary">
                <div>
                  <small>TARGET</small>
                  <strong>{plan.plan.target.join(" · ") || "Home"}</strong>
                </div>
                <div>
                  <small>GUARANTEE</small>
                  <strong>{pair(plan.plan.value)}</strong>
                </div>
                <div>
                  <small>UNINTERRUPTED</small>
                  <strong>{pair(plan.plan.uninterrupted.pair)}</strong>
                </div>
              </div>
              <p>
                {fmt(plan.counts.after)} / {fmt(plan.counts.before)} admissible
                instructions · {fmt(plan.states)} states ·{" "}
                {plan.elapsedMs.toFixed(1)} ms
              </p>
              <table>
                <thead>
                  <tr>
                    <th>Outcome</th>
                    <th>Successor</th>
                    <th>Worst continuation</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.plan.branches.map((b) => (
                    <tr key={b.outcome}>
                      <td>
                        <button
                          className="outline"
                          onClick={() =>
                            run(async () =>
                              setBranch(
                                await api(path + "/branch", {
                                  target: plan.plan.target,
                                  stall: b.outcome,
                                  ...(at === null ? {} : { at }),
                                }),
                              ),
                            )
                          }
                        >
                          {b.outcome === -1
                            ? "Full"
                            : letters[b.outcome] + " stall"}
                        </button>
                      </td>
                      <td>{b.next}</td>
                      <td>{pair(b.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {branch && (
                <p>
                  Realised {branch.cells.join(" · ")} → next preferred{" "}
                  {branch.continuation?.plan?.target.join(" · ") || "end"} ·{" "}
                  {pair(branch.continuation?.plan?.value)}
                </p>
              )}
            </>
          ) : (
            <p className="error">No guaranteed continuation.</p>
          )}
        </section>
      )}
      {analysis && (
        <section className="panel">
          <h3>Greedy comparison</h3>
          <p>
            Nearest next-cue target: {analysis.greedy.target?.join(" · ")} ·
            Manhattan {analysis.greedy.distance}. Full execution geometry only;
            not necessarily admissible.
          </p>
        </section>
      )}
      {cert && (
        <section className="panel">
          <div className="panel-head">
            <h3>
              {cert.valid
                ? "Verified structure pending independent checker"
                : "Failure explanation"}
            </h3>
            <button
              className="outline"
              onClick={() => download(id + "-certificate.json", cert)}
            >
              Download certificate
            </button>
          </div>
          {cert.valid && entry ? (
            <>
              <p>State {node}</p>
              <p>
                Target: {entry.target.join(" · ") || "Closing frame"} ·{" "}
                {pair(entry.value)}
              </p>
              <button className="outline" onClick={() => setNode(cert.root)}>
                Return to opening
              </button>
              <div className="branch-grid">
                {entry.branches.map((b) => (
                  <button
                    key={b.outcome}
                    className="branch"
                    onClick={() => setNode(b.next)}
                  >
                    <small>
                      {b.outcome === -1
                        ? "Full execution"
                        : "Stall " + letters[b.outcome]}
                    </small>
                    <strong>{pair(b.value)}</strong>
                    <span>Expand →</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <pre>
              {JSON.stringify(
                cert.failures[cert.root] || cert.openingViolation,
                null,
                2,
              )}
            </pre>
          )}
        </section>
      )}
    </>
  );
}
function Journal({ s, score, events, id, selectVersion }) {
  return (
    <>
      <div className="page-head">
        <h2>Performance journal</h2>
        <p>Durable accepted commands and decision snapshots.</p>
      </div>
      <div className="buttons">
        <button
          className="primary"
          onClick={() => download(id + "-journal.json", events)}
        >
          Export journal
        </button>
        <button className="outline" onClick={() => window.print()}>
          Print critic report
        </button>
        <button
          className="outline"
          onClick={() =>
            download(id + "-report.json", {
              score,
              model: s.modelData,
              state: s,
              events,
            })
          }
        >
          Export critic evidence
        </button>
      </div>
      <section className="panel">
        <div className="policy-summary">
          <div>
            <small>PUBLICATION</small>
            <strong>{s.phase}</strong>
          </div>
          <div>
            <small>ACTUAL COST</small>
            <strong>{pair([s.energy, s.loss])}</strong>
          </div>
          <div>
            <small>PREFERRED POLICY</small>
            <strong>{s.preferred ? "Followed" : "Alternative"}</strong>
          </div>
        </div>
        <p>
          Score {s.scoreId} · Model {s.modelId}
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Version</th>
                <th>Desk</th>
                <th>Action</th>
                <th>Beat</th>
                <th>Actual pose</th>
                <th>Request</th>
                <th>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.version}>
                  <td>
                    <button
                      className="outline"
                      onClick={() => selectVersion(e.version)}
                    >
                      v{e.version}
                    </button>
                  </td>
                  <td>{e.actor}</td>
                  <td>{e.command.action}</td>
                  <td>{e.snapshot.tick}</td>
                  <td>{e.snapshot.cells.join(" · ")}</td>
                  <td title={e.requestId}>{e.requestId?.slice(0, 8)}</td>
                  <td>{new Date(e.at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!events.length && <p className="muted">No accepted commands yet.</p>}
      </section>
    </>
  );
}
createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <HashRouter>
      <App />
    </HashRouter>
  </Provider>,
);
