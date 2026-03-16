import { useState, useRef, useEffect } from "react";
import Papa from "papaparse";

function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

const TRIAGE_PROMPT = (symptoms) =>
`You are an emergency medical triage assistant in India. A patient describes their symptoms. Classify the medical specialty needed.
Symptoms: "${symptoms}"
Reply ONLY with a valid JSON object, no markdown, no explanation:
{"specialty":"cardiology","confidence":0.88,"urgency":"high","reasoning":"Brief 1-sentence reason","tip":"One practical immediate action"}
Rules:
- specialty: "cardiology" | "neurology" | "general"
- urgency: "high" | "medium" | "low"
- confidence: 0.0–1.0
- reasoning: max 15 words
- tip: max 12 words`;

const URGENCY = {
  high:   { color: "#ef4444", bg: "rgba(239,68,68,0.12)",   label: "HIGH URGENCY" },
  medium: { color: "#f59e0b", bg: "rgba(245,158,11,0.12)",  label: "MODERATE" },
  low:    { color: "#22c55e", bg: "rgba(34,197,94,0.12)",   label: "NON-URGENT" },
};
const SPECIALTY = {
  cardiology: { icon: "🫀", color: "#f87171", label: "Cardiology" },
  neurology:  { icon: "🧠", color: "#c084fc", label: "Neurology" },
  general:    { icon: "🏥", color: "#60a5fa", label: "General" },
};

export default function App() {
  const [symptoms, setSymptoms]         = useState("");
  const [step, setStep]                 = useState("input");
  const [hospitals, setHospitals]       = useState([]);
  const [userLocation, setUserLocation] = useState(null);
  const [triage, setTriage]             = useState(null);
  const [results, setResults]           = useState([]);
  const [expanded, setExpanded]         = useState(null);
  const [error, setError]               = useState(null);
  const [csvLoaded, setCsvLoaded]       = useState(false);
  const taRef = useRef(null);

  // ── STEP 1: Load CSV from public folder ──
  useEffect(() => {
    Papa.parse("/hospitals_west_midnapore.csv", {
      download: true,
      header: true,
      dynamicTyping: true,
      complete: ({ data }) => {
        const parsed = data
          .filter(r => r.name && r.latitude)
          .map((r, i) => ({
            id: i + 1,
            name: r.name,
            address: r.address,
            lat: parseFloat(r.latitude),
            lng: parseFloat(r.longitude),
            phone: r.phone ? String(r.phone) : null,
            rating: r.rating || null,
            cardiology: r.cardiology === true || r.cardiology === "True",
            neurology:  r.neurology  === true || r.neurology  === "True",
            emergency_24x7: r.emergency_24x7 === true || r.emergency_24x7 === "True",
          }));
        setHospitals(parsed);
        setCsvLoaded(true);
      },
    });
    taRef.current?.focus();
  }, []);

  // ── STEP 2: Get GPS ──
  async function getLocation() {
    return new Promise((resolve) => {
      navigator.geolocation?.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
        ()  => resolve({ lat: 22.4250, lng: 87.3190 }) // fallback: district center
      );
    });
  }

  // ── STEP 3: GROK API triage ──
async function callGROK(prompt) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${import.meta.env.VITE_GROQ_KEY}`,
    },
    body: JSON.stringify({
      model: "llama-3.3-70b-versatile",
      max_tokens: 300,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  const data = await res.json();
  const text = data.choices?.[0]?.message?.content || "";
  return JSON.parse(text.replace(/```json|```/g, "").trim());
}


  async function handleAnalyze() {
    if (!symptoms.trim()) return;
    setError(null);
    try {
      setStep("locating");
      const loc = await getLocation();
      setUserLocation(loc);

      setStep("triaging");
      const result = await callGROK(TRIAGE_PROMPT(symptoms));
      setTriage(result);

      // ── STEP 4: Filter + sort by distance ──
      const filtered = hospitals
        .filter(h => {
          if (result.specialty === "cardiology") return h.cardiology || h.emergency_24x7;
          if (result.specialty === "neurology")  return h.neurology  || h.emergency_24x7;
          return true;
        })
        .map(h => ({ ...h, distance: haversine(loc.lat, loc.lng, h.lat, h.lng) }))
        .sort((a, b) => {
          const aMatch = result.specialty === "cardiology" ? a.cardiology : result.specialty === "neurology" ? a.neurology : false;
          const bMatch = result.specialty === "cardiology" ? b.cardiology : result.specialty === "neurology" ? b.neurology : false;
          if (aMatch && !bMatch) return -1;
          if (!aMatch && bMatch) return 1;
          return a.distance - b.distance;
        });

      setResults(filtered);
      setStep("results");
    } catch (e) {
      setError("Something went wrong. Check your API key or try again.");
      setStep("input");
    }
  }

  // ── STEP 5: Open Google Maps directions ──
  function openDirections(h) {
    const origin = userLocation ? `${userLocation.lat},${userLocation.lng}` : "";
    window.open(`https://www.google.com/maps/dir/${origin}/${h.lat},${h.lng}`, "_blank");
  }

  const sp  = triage ? SPECIALTY[triage.specialty] : null;
  const urg = triage ? URGENCY[triage.urgency]     : null;

  return (
    <div style={{ minHeight:"100vh", background:"#050d1a", fontFamily:"'Segoe UI',system-ui,sans-serif", color:"#dde6f0" }}>

      {/* Header */}
      <div style={{ borderBottom:"1px solid rgba(255,255,255,0.06)", padding:"14px 24px", display:"flex", alignItems:"center", justifyContent:"space-between", background:"rgba(0,0,0,0.3)" }}>
        <div>
          <span style={{ fontSize:17, fontWeight:700, color:"#e2eaf4" }}>🏥 MediRoute</span>
          <span style={{ marginLeft:10, fontSize:11, color:"#3d6480", letterSpacing:"0.12em" }}>PASCHIM MEDINIPUR</span>
        </div>
        <div style={{ fontSize:11, color: csvLoaded ? "#22c55e" : "#f59e0b" }}>
          {csvLoaded ? `✓ ${hospitals.length} hospitals loaded` : "Loading hospitals..."}
        </div>
      </div>

      <div style={{ maxWidth:680, margin:"0 auto", padding:"32px 20px 60px" }}>

        {/* Input panel */}
        {step !== "results" && (
          <div style={{ background:"rgba(255,255,255,0.03)", border:"1px solid rgba(255,255,255,0.07)", borderRadius:14, padding:28 }}>
            <div style={{ fontSize:12, letterSpacing:"0.15em", color:"#3d7ab5", textTransform:"uppercase", marginBottom:10 }}>
              Describe your symptoms
            </div>
            <textarea
              ref={taRef}
              value={symptoms}
              onChange={e => setSymptoms(e.target.value)}
              disabled={step !== "input"}
              placeholder="e.g. severe chest pain radiating to left arm, sweating, difficulty breathing..."
              style={{ width:"100%", minHeight:110, background:"rgba(0,0,0,0.4)", border:"1px solid rgba(255,255,255,0.09)", borderRadius:9, padding:"12px 14px", color:"#dde6f0", fontSize:14, lineHeight:1.65, fontFamily:"inherit", resize:"vertical", outline:"none", boxSizing:"border-box" }}
            />

            {step !== "input" && (
              <div style={{ marginTop:14, display:"flex", gap:10, alignItems:"center" }}>
                <div style={{ width:8, height:8, borderRadius:"50%", background:"#3b82f6", animation:"blink 1s infinite" }} />
                <span style={{ fontSize:13, color:"#4a85a8" }}>
                  {step === "locating" ? "📍 Getting your GPS location..." : "🧠 Analysing symptoms with AI..."}
                </span>
              </div>
            )}

            {error && <div style={{ marginTop:12, fontSize:13, color:"#f87171" }}>{error}</div>}

            <button
              onClick={handleAnalyze}
              disabled={step !== "input" || !symptoms.trim() || !csvLoaded}
              style={{ marginTop:18, width:"100%", padding:"13px", background: step!=="input"||!symptoms.trim() ? "rgba(59,130,246,0.1)" : "linear-gradient(135deg,#1d4ed8,#2563eb)", border:"1px solid rgba(59,130,246,0.3)", borderRadius:9, color: step!=="input"||!symptoms.trim() ? "#2d4f6e":"#e8f0fe", fontSize:14, cursor: step!=="input"||!symptoms.trim() ? "not-allowed":"pointer", fontFamily:"inherit", fontWeight:600 }}
            >
              {step === "input" ? "Analyse Symptoms & Find Hospital →" : "Analysing..."}
            </button>
            <p style={{ textAlign:"center", fontSize:11, color:"#1e3a4f", margin:"12px 0 0" }}>
              ⚠ For emergencies call 108. This does not replace medical advice.
            </p>
          </div>
        )}

        {/* Results */}
        {step === "results" && triage && (
          <>
            {/* Triage banner */}
            <div style={{ borderRadius:12, padding:"20px 22px", marginBottom:24, background:urg.bg, border:`1px solid ${urg.color}33` }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", flexWrap:"wrap", gap:12 }}>
                <div style={{ display:"flex", alignItems:"center", gap:12 }}>
                  <span style={{ fontSize:32 }}>{sp.icon}</span>
                  <div>
                    <div style={{ fontSize:11, letterSpacing:"0.2em", color:"#4a85a8", marginBottom:3 }}>AI TRIAGE RESULT</div>
                    <div style={{ fontSize:20, fontWeight:700, color:sp.color }}>{sp.label}</div>
                    <div style={{ fontSize:12, color:"#5a8fb8" }}>{Math.round(triage.confidence*100)}% confidence</div>
                  </div>
                </div>
                <div style={{ padding:"5px 14px", borderRadius:20, background:`${urg.color}22`, color:urg.color, fontSize:11, fontWeight:700, letterSpacing:"0.12em" }}>
                  {urg.label}
                </div>
              </div>
              <div style={{ marginTop:12, fontSize:13, color:"#8ab4cc", fontStyle:"italic" }}>💡 {triage.reasoning}</div>
              {triage.tip && <div style={{ marginTop:8, fontSize:12, color:"#5a8080", background:"rgba(255,255,255,0.03)", padding:"8px 12px", borderRadius:7 }}>👉 <strong>Immediate tip:</strong> {triage.tip}</div>}
            </div>

            {/* Hospital list */}
            <div style={{ fontSize:12, letterSpacing:"0.15em", color:"#3d6480", textTransform:"uppercase", marginBottom:14 }}>
              Hospitals — sorted by relevance + distance &nbsp;·&nbsp; {results.length} found
            </div>

            <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
              {results.map((h, i) => {
                const isSpecMatch = triage.specialty==="cardiology" ? h.cardiology : triage.specialty==="neurology" ? h.neurology : false;
                const isOpen = expanded === h.id;
                return (
                  <div key={h.id} onClick={() => setExpanded(isOpen ? null : h.id)}
                    style={{ background: i===0 ? "rgba(59,130,246,0.07)" : "rgba(255,255,255,0.02)", border: i===0 ? "1px solid rgba(59,130,246,0.2)" : "1px solid rgba(255,255,255,0.05)", borderRadius:11, padding:"16px 18px", cursor:"pointer" }}>
                    <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", gap:10 }}>
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:5 }}>
                          {i===0 && <span style={{ fontSize:10, background:"#1d4ed8", color:"#93c5fd", padding:"2px 8px", borderRadius:8 }}>NEAREST MATCH</span>}
                          {isSpecMatch && <span style={{ fontSize:10, background:`${sp.color}22`, color:sp.color, padding:"2px 8px", borderRadius:8 }}>{sp.icon} {sp.label}</span>}
                          {h.emergency_24x7 && <span style={{ fontSize:10, background:"rgba(34,197,94,0.1)", color:"#86efac", padding:"2px 8px", borderRadius:8 }}>⚡ 24×7</span>}
                        </div>
                        <div style={{ fontSize:15, color:"#dde6f0", fontWeight:600, marginBottom:3, lineHeight:1.3 }}>{h.name}</div>
                        <div style={{ fontSize:12, color:"#3d6480" }}>{h.address}</div>
                      </div>
                      <div style={{ textAlign:"right", flexShrink:0 }}>
                        <div style={{ fontSize:19, fontWeight:700, color:"#60a5fa" }}>{h.distance.toFixed(1)}<span style={{ fontSize:12, fontWeight:400, color:"#2d5070" }}> km</span></div>
                        {h.rating && <div style={{ fontSize:11, color:"#4a6a82" }}>⭐ {h.rating}</div>}
                      </div>
                    </div>

                    {isOpen && (
                      <div style={{ marginTop:14, paddingTop:14, borderTop:"1px solid rgba(255,255,255,0.06)", display:"flex", gap:8, flexWrap:"wrap" }} onClick={e=>e.stopPropagation()}>
                        {h.phone && (
                          <a href={`tel:${h.phone.replace(/\s/g,"")}`}
                            style={{ flex:1, minWidth:130, padding:"9px 14px", background:"rgba(34,197,94,0.1)", border:"1px solid rgba(34,197,94,0.2)", borderRadius:8, color:"#86efac", textDecoration:"none", textAlign:"center", fontSize:13 }}>
                            📞 {h.phone}
                          </a>
                        )}
                        {/* STEP 5 — Google Maps route */}
                        <button onClick={() => openDirections(h)}
                          style={{ flex:1, minWidth:130, padding:"9px 14px", background:"rgba(59,130,246,0.12)", border:"1px solid rgba(59,130,246,0.25)", borderRadius:8, color:"#93c5fd", cursor:"pointer", fontSize:13, fontFamily:"inherit" }}>
                          🗺 Get Route
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <button onClick={() => { setStep("input"); setSymptoms(""); setTriage(null); setExpanded(null); }}
              style={{ marginTop:24, width:"100%", padding:"11px", background:"transparent", border:"1px solid rgba(255,255,255,0.07)", borderRadius:9, color:"#2d4a5f", cursor:"pointer", fontSize:13, fontFamily:"inherit" }}>
              ← New Search
            </button>
          </>
        )}
      </div>
      <style>{`@keyframes blink{0%,100%{opacity:1}50%{opacity:0.2}}*{box-sizing:border-box}`}</style>
    </div>
  );
}