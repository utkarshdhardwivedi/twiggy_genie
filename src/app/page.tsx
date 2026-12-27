"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

interface UserProfile {
  id: string;
  email: string | null;
  name: string;
  city: string;
  address_text: string;
  diet: Diet;
  allergens: string[];
  default_budget: number | null;
}

interface CartItem {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
}

interface Cart {
  restaurant_id: string | null;
  restaurant_name: string | null;
  currently_open: boolean | null;
  items: CartItem[];
  total_items: number;
  total_amount: number;
  eta_minutes: number | null;
  active_budget: number | null;
}

interface Order {
  order_id: string;
  restaurant_name: string;
  total_amount: number;
  eta_minutes: number;
  status: string;
  can_cancel: boolean;
  created_at: string;
}

interface ToolTraceEntry {
  toolName: string;
  args: unknown;
  result: unknown;
  isError: boolean;
}

interface ChatMsg {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolTraceEntry[];
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const DIETS: Diet[] = ["veg", "jain", "eggetarian", "nonveg"];
const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "tree_nut", "egg", "shellfish"];

export default function HomePage() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);

  // Auth form state
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("Indiranagar, Bengaluru");
  const [diet, setDiet] = useState<Diet>("veg");
  const [selectedAllergens, setSelectedAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState<string>("500");
  const [authError, setAuthError] = useState<string | null>(null);
  const [showProfileEdit, setShowProfileEdit] = useState(false);

  const chatEndRef = useRef<HTMLDivElement>(null);

  const apiFetch = useCallback(
    async (url: string, init: RequestInit = {}, overrideToken?: string) => {
      const activeToken = overrideToken ?? token;
      const headers = new Headers(init.headers);
      if (activeToken) {
        headers.set("Authorization", `Bearer ${activeToken}`);
      }
      if (init.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      return fetch(url, { ...init, headers });
    },
    [token]
  );

  const refreshState = useCallback(
    async (overrideToken?: string) => {
      const meRes = await apiFetch("/api/auth/me", {}, overrideToken);
      if (!meRes.ok) {
        setUser(null);
        return;
      }
      const meData = await meRes.json();
      setUser(meData.user);
      setCity(meData.user.city);
      setAddress(meData.user.address_text);
      setDiet(meData.user.diet);
      setSelectedAllergens(meData.user.allergens ?? []);
      setBudget(meData.user.default_budget ? String(meData.user.default_budget) : "");

      const [cartRes, ordersRes] = await Promise.all([
        apiFetch("/api/cart", {}, overrideToken),
        apiFetch("/api/orders", {}, overrideToken),
      ]);
      if (cartRes.ok) setCart(await cartRes.json());
      if (ordersRes.ok) {
        const od = await ordersRes.json();
        setOrders(od.orders ?? []);
      }
    },
    [apiFetch]
  );

  useEffect(() => {
    const saved = localStorage.getItem("twiggy_token");
    if (saved) setToken(saved);
    refreshState(saved ?? undefined);
  }, [refreshState]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    const url = authMode === "login" ? "/api/auth/login" : "/api/auth/signup";
    const payload =
      authMode === "login"
        ? { email, password }
        : {
            email,
            password,
            name,
            city,
            address_text: address,
            diet,
            allergens: selectedAllergens,
            default_budget: budget ? Number(budget) : null,
          };

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthError(data.error ?? "Authentication failed");
      return;
    }
    localStorage.setItem("twiggy_token", data.token);
    setToken(data.token);
    setMessages([]);
    setSessionId(null);
    await refreshState(data.token);
  }

  async function handleQuickDemo() {
    setAuthError(null);
    const res = await fetch("/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet,
        allergens: selectedAllergens,
        city,
        budget: budget ? Number(budget) : 500,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthError(data.error ?? "Failed to create demo session");
      return;
    }
    localStorage.setItem("twiggy_token", data.token);
    setToken(data.token);
    setMessages([]);
    setSessionId(null);
    await refreshState(data.token);
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    localStorage.removeItem("twiggy_token");
    setToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    setMessages([]);
    setSessionId(null);
  }

  async function handleProfileSave(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiFetch("/api/auth/me", {
      method: "PATCH",
      body: JSON.stringify({
        city,
        address_text: address,
        diet,
        allergens: selectedAllergens,
        default_budget: budget ? Number(budget) : null,
      }),
    });
    if (res.ok) {
      setShowProfileEdit(false);
      await refreshState();
    }
  }

  async function handleCartQty(dishId: string, quantity: number) {
    const res = await apiFetch("/api/cart", {
      method: "POST",
      body: JSON.stringify({ dish_id: dishId, quantity }),
    });
    if (res.ok) {
      setCart(await res.json());
    }
  }

  async function handleCancelOrder(orderId: string) {
    const res = await apiFetch(`/api/orders/${orderId}/cancel`, { method: "POST" });
    if (res.ok) {
      await refreshState();
    }
  }

  async function sendChatMessage(textToSend?: string) {
    const msgText = (textToSend ?? input).trim();
    if (!msgText || streaming) return;

    if (!textToSend) setInput("");
    const userMsg: ChatMsg = { id: `u_${Date.now()}`, role: "user", content: msgText };
    const assistantId = `a_${Date.now()}`;
    const assistantMsg: ChatMsg = {
      id: assistantId,
      role: "assistant",
      content: "",
      toolCalls: [],
    };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setStreaming(true);

    try {
      const res = await apiFetch("/api/chat", {
        method: "POST",
        body: JSON.stringify({ message: msgText, session_id: sessionId }),
      });

      if (!res.body) throw new Error("No response stream");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) continue;
          const evt = JSON.parse(line);
          if (evt.type === "session" && evt.session_id) {
            setSessionId(evt.session_id);
          } else if (evt.type === "tool_trace") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, toolCalls: [...(m.toolCalls ?? []), evt.entry] }
                  : m
              )
            );
          } else if (evt.type === "text_delta") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + evt.delta } : m
              )
            );
          } else if (evt.type === "done") {
            if (evt.cart) setCart(evt.cart);
            if (evt.orders) setOrders(evt.orders);
          } else if (evt.type === "error") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: m.content || `Error: ${evt.error}` }
                  : m
              )
            );
          }
        }
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, content: err instanceof Error ? err.message : "Request failed" }
            : m
        )
      );
    } finally {
      setStreaming(false);
    }
  }

  function toggleAllergen(a: string) {
    setSelectedAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
    );
  }

  if (!user) {
    return (
      <main style={{ maxWidth: 460, margin: "3rem auto", padding: "1.5rem", background: "#fff", borderRadius: 12, boxShadow: "0 1px 4px rgba(0,0,0,0.08)" }}>
        <h1 style={{ marginTop: 0 }}>Twiggy Genie</h1>
        <p style={{ color: "#475569", fontSize: 14 }}>
          Sign in, create an account, or launch a quick demo profile to start ordering.
        </p>

        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <button
            type="button"
            onClick={() => setAuthMode("login")}
            style={{ flex: 1, padding: 8, borderRadius: 6, border: "1px solid #cbd5e1", background: authMode === "login" ? "#0f172a" : "#fff", color: authMode === "login" ? "#fff" : "#0f172a", cursor: "pointer" }}
          >
            Login
          </button>
          <button
            type="button"
            onClick={() => setAuthMode("signup")}
            style={{ flex: 1, padding: 8, borderRadius: 6, border: "1px solid #cbd5e1", background: authMode === "signup" ? "#0f172a" : "#fff", color: authMode === "signup" ? "#fff" : "#0f172a", cursor: "pointer" }}
          >
            Sign Up
          </button>
        </div>

        <form onSubmit={handleAuthSubmit} style={{ display: "grid", gap: 10 }}>
          <input
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            style={{ padding: 8, borderRadius: 6, border: "1px solid #cbd5e1" }}
          />
          <input
            type="password"
            placeholder="Password (min 6 chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            style={{ padding: 8, borderRadius: 6, border: "1px solid #cbd5e1" }}
          />

          {authMode === "signup" && (
            <>
              <input
                type="text"
                placeholder="Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                style={{ padding: 8, borderRadius: 6, border: "1px solid #cbd5e1" }}
              />
              <select value={city} onChange={(e) => setCity(e.target.value)} style={{ padding: 8, borderRadius: 6, border: "1px solid #cbd5e1" }}>
                {CITIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Delivery address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                style={{ padding: 8, borderRadius: 6, border: "1px solid #cbd5e1" }}
              />
              <select value={diet} onChange={(e) => setDiet(e.target.value as Diet)} style={{ padding: 8, borderRadius: 6, border: "1px solid #cbd5e1" }}>
                {DIETS.map((d) => (
                  <option key={d} value={d}>Diet: {d}</option>
                ))}
              </select>
              <input
                type="number"
                placeholder="Default budget (₹)"
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                style={{ padding: 8, borderRadius: 6, border: "1px solid #cbd5e1" }}
              />
              <div style={{ fontSize: 13 }}>
                <div style={{ marginBottom: 4, fontWeight: 600 }}>Allergens:</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {ALLERGENS.map((a) => (
                    <label key={a} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      <input
                        type="checkbox"
                        checked={selectedAllergens.includes(a)}
                        onChange={() => toggleAllergen(a)}
                      />
                      {a}
                    </label>
                  ))}
                </div>
              </div>
            </>
          )}

          {authError && <div style={{ color: "#dc2626", fontSize: 13 }}>{authError}</div>}

          <button type="submit" style={{ padding: 10, borderRadius: 6, border: "none", background: "#ea580c", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
            {authMode === "login" ? "Login" : "Create Account"}
          </button>
        </form>

        <hr style={{ margin: "16px 0", border: "none", borderTop: "1px solid #e2e8f0" }} />
        <button
          type="button"
          onClick={handleQuickDemo}
          style={{ width: "100%", padding: 10, borderRadius: 6, border: "1px solid #cbd5e1", background: "#f1f5f9", fontWeight: 600, cursor: "pointer" }}
        >
          Quick Demo Session ({city}, {diet})
        </button>
      </main>
    );
  }

  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", padding: "1rem" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0.75rem 1rem", background: "#fff", borderRadius: 10, marginBottom: 16, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
        <div>
          <strong style={{ fontSize: 18 }}>Twiggy Genie</strong>
          <span style={{ marginLeft: 12, fontSize: 13, color: "#475569" }}>
            {user.city} · Diet: <b>{user.diet}</b> · Allergens:{" "}
            <b>{user.allergens.length ? user.allergens.join(", ") : "none"}</b> · Budget:{" "}
            <b>{user.default_budget ? `₹${user.default_budget}` : "none"}</b>
          </span>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            onClick={() => setShowProfileEdit((v) => !v)}
            style={{ padding: "6px 12px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff", cursor: "pointer" }}
          >
            {showProfileEdit ? "Close Profile" : "Edit Profile"}
          </button>
          <button
            type="button"
            onClick={handleLogout}
            style={{ padding: "6px 12px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff", cursor: "pointer" }}
          >
            Logout
          </button>
        </div>
      </header>

      {showProfileEdit && (
        <form onSubmit={handleProfileSave} style={{ background: "#fff", padding: 16, borderRadius: 10, marginBottom: 16, display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
          <select value={city} onChange={(e) => setCity(e.target.value)} style={{ padding: 6, borderRadius: 6, border: "1px solid #cbd5e1" }}>
            {CITIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Address" style={{ padding: 6, borderRadius: 6, border: "1px solid #cbd5e1", minWidth: 200 }} />
          <select value={diet} onChange={(e) => setDiet(e.target.value as Diet)} style={{ padding: 6, borderRadius: 6, border: "1px solid #cbd5e1" }}>
            {DIETS.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
          <input type="number" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="Budget ₹" style={{ padding: 6, borderRadius: 6, border: "1px solid #cbd5e1", width: 100 }} />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 13 }}>
            {ALLERGENS.map((a) => (
              <label key={a}>
                <input type="checkbox" checked={selectedAllergens.includes(a)} onChange={() => toggleAllergen(a)} /> {a}
              </label>
            ))}
          </div>
          <button type="submit" style={{ padding: "6px 14px", borderRadius: 6, border: "none", background: "#0f172a", color: "#fff", cursor: "pointer" }}>
            Save
          </button>
        </form>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1.6fr 1fr", gap: 16, alignItems: "start" }}>
        {/* Chat Panel */}
        <section style={{ background: "#fff", borderRadius: 10, padding: 16, boxShadow: "0 1px 3px rgba(0,0,0,0.06)", display: "flex", flexDirection: "column", height: "75vh" }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
            {[
              `Find top rated restaurants in ${user.city}`,
              "Show menu for R001",
              "Order something spicy under 350",
            ].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => sendChatMessage(q)}
                style={{ fontSize: 12, padding: "4px 10px", borderRadius: 999, border: "1px solid #e2e8f0", background: "#f8fafc", cursor: "pointer" }}
              >
                {q}
              </button>
            ))}
          </div>

          <div style={{ flex: 1, overflowY: "auto", paddingRight: 4, display: "flex", flexDirection: "column", gap: 12 }}>
            {messages.length === 0 && (
              <div style={{ color: "#64748b", fontSize: 14, marginTop: 20 }}>
                Ask Genie to search restaurants, inspect menus, edit your cart, or place an order.
              </div>
            )}
            {messages.map((m) => (
              <div
                key={m.id}
                style={{
                  alignSelf: m.role === "user" ? "flex-end" : "flex-start",
                  maxWidth: "85%",
                  background: m.role === "user" ? "#ea580c" : "#f1f5f9",
                  color: m.role === "user" ? "#fff" : "#0f172a",
                  padding: "10px 14px",
                  borderRadius: 10,
                  fontSize: 14,
                  whiteSpace: "pre-wrap",
                }}
              >
                {m.toolCalls && m.toolCalls.length > 0 && (
                  <details style={{ marginBottom: 8, fontSize: 12, background: "#e2e8f0", color: "#0f172a", padding: "6px 8px", borderRadius: 6 }}>
                    <summary style={{ cursor: "pointer", fontWeight: 600 }}>
                      Tool Trace ({m.toolCalls.length} call{m.toolCalls.length > 1 ? "s" : ""})
                    </summary>
                    <div style={{ marginTop: 6, display: "grid", gap: 6 }}>
                      {m.toolCalls.map((tc, idx) => (
                        <div key={idx} style={{ background: "#fff", padding: 6, borderRadius: 4, borderLeft: `3px solid ${tc.isError ? "#dc2626" : "#16a34a"}` }}>
                          <div><b>{tc.toolName}</b>({JSON.stringify(tc.args)})</div>
                          <div style={{ color: tc.isError ? "#dc2626" : "#334155", wordBreak: "break-word" }}>
                            {JSON.stringify(tc.result).slice(0, 260)}
                            {JSON.stringify(tc.result).length > 260 ? "..." : ""}
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
                {m.content || (streaming && m.role === "assistant" ? "Thinking..." : "")}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendChatMessage();
            }}
            style={{ display: "flex", gap: 8, marginTop: 12 }}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Type a message (e.g. 'make it two', 'yes')..."
              disabled={streaming}
              style={{ flex: 1, padding: 10, borderRadius: 8, border: "1px solid #cbd5e1" }}
            />
            <button
              type="submit"
              disabled={streaming}
              style={{ padding: "10px 18px", borderRadius: 8, border: "none", background: "#0f172a", color: "#fff", fontWeight: 600, cursor: "pointer" }}
            >
              {streaming ? "..." : "Send"}
            </button>
          </form>
        </section>

        {/* Cart & Orders Panel */}
        <aside style={{ display: "grid", gap: 16 }}>
          <div style={{ background: "#fff", borderRadius: 10, padding: 16, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
            <h2 style={{ margin: "0 0 10px 0", fontSize: 16 }}>Live Cart</h2>
            {!cart || cart.items.length === 0 ? (
              <div style={{ fontSize: 13, color: "#64748b" }}>Cart is empty.</div>
            ) : (
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
                  {cart.restaurant_name} · ETA ~{cart.eta_minutes} min
                </div>
                <div style={{ display: "grid", gap: 8 }}>
                  {cart.items.map((item) => (
                    <div key={item.dish_id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13 }}>
                      <div>
                        <div>{item.name}</div>
                        <div style={{ color: "#64748b", fontSize: 12 }}>₹{item.unit_price} × {item.quantity} = ₹{item.line_total}</div>
                      </div>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button type="button" onClick={() => handleCartQty(item.dish_id, item.quantity - 1)}>-</button>
                        <button type="button" onClick={() => handleCartQty(item.dish_id, item.quantity + 1)}>+</button>
                      </div>
                    </div>
                  ))}
                </div>
                <hr style={{ margin: "10px 0", border: "none", borderTop: "1px solid #e2e8f0" }} />
                <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
                  <span>Total</span>
                  <span>₹{cart.total_amount}</span>
                </div>
              </div>
            )}
          </div>

          <div style={{ background: "#fff", borderRadius: 10, padding: 16, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <h2 style={{ margin: 0, fontSize: 16 }}>Orders</h2>
              <button type="button" onClick={() => refreshState()} style={{ fontSize: 12, padding: "4px 8px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff", cursor: "pointer" }}>
                Refresh
              </button>
            </div>
            {orders.length === 0 ? (
              <div style={{ fontSize: 13, color: "#64748b" }}>No orders yet.</div>
            ) : (
              <div style={{ display: "grid", gap: 8 }}>
                {orders.map((o) => (
                  <div key={o.order_id} style={{ fontSize: 13, padding: 8, background: "#f8fafc", borderRadius: 6, border: "1px solid #e2e8f0" }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <b>{o.order_id}</b>
                      <span style={{ fontWeight: 600, color: o.status === "CANCELLED" ? "#dc2626" : "#0f766e" }}>{o.status}</span>
                    </div>
                    <div style={{ color: "#475569", fontSize: 12 }}>
                      {o.restaurant_name} · ₹{o.total_amount} · ETA {o.eta_minutes}m
                    </div>
                    {o.can_cancel && (
                      <button
                        type="button"
                        onClick={() => handleCancelOrder(o.order_id)}
                        style={{ marginTop: 6, fontSize: 12, padding: "3px 8px", borderRadius: 4, border: "1px solid #fca5a5", background: "#fef2f2", color: "#dc2626", cursor: "pointer" }}
                      >
                        Cancel Order
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
