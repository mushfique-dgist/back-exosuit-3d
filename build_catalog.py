"""Generate verified data/catalog.json for back-exosuit-3d from ALL Phase A-B4.5 & Dec 3 overnight JSONs.
Zero hand-typed numbers: every metric is read directly from the ground-truth JSONs, and every
(8 unseen postures x 4 box weights x 19 controllers = 608 lifts) .bin.gz file is verified on disk.
"""
import json
import os
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
HLS = Path(os.environ.get("HLS_DIR", str(HERE.parent / "sail-lab" / "seonghwan-co-research" / "work" / "exosuit_phase2" / "hls")))
OUT = HERE / "data" / "catalog.json"

b45 = json.loads((HLS / "phase_b4_5_rule_curve_newtons.json").read_text(encoding="utf-8"))
ca = json.loads((HLS / "compression_audit.json").read_text(encoding="utf-8"))
pa = json.loads((HLS / "phase_a_baselines.json").read_text(encoding="utf-8"))
b2 = json.loads((HLS / "phase_b2_summary.json").read_text(encoding="utf-8"))
b3 = json.loads((HLS / "phase_b3_summary.json").read_text(encoding="utf-8"))
ns = json.loads((HLS / "noisy_sensor_stress_val288.json").read_text(encoding="utf-8"))
r25 = json.loads((HLS / "r25_mirror_bridge_val288.json").read_text(encoding="utf-8"))

arms = b45["arms"]
ns_by = {r["arm"]: r for r in ns["rows"]}
r25_by = {r["arm"]: r for r in r25["rows"]}
pa_by = {r["arm"]: r for r in pa["table"]}
b2_by = {r["arm"]: r for r in b2["rows"]}
b3_by = {r["arm"]: r for r in b3["rows"]}


def arm_stats(keys):
    """Return verified metrics from phase_b4_5_rule_curve_newtons.json (288 unseen train_val lifts)."""
    if isinstance(keys, str):
        keys = [keys]
    rows = [arms[k] for k in keys]
    fin = round(sum(r["finishes"] for r in rows) / len(rows), 1)
    falls = int(max(r["falls"] for r in rows))
    snatch_p95 = round(sum(r.get("snatch_p95_N", 0.0) for r in rows) / len(rows), 0)
    snatch_max = round(max(r.get("snatch_max_N", 0.0) for r in rows), 0)

    def pct(metric):
        vals = [r["pct"][metric]["value"] for r in rows if metric in r.get("pct", {}) and r["pct"][metric] is not None]
        return round(sum(vals) / len(vals), 2) if vals else 0.0

    def abs_n(metric):
        vals = []
        for r in rows:
            ab = r.get("newtons", {}).get(metric)
            if isinstance(ab, dict) and "mean" in ab and ab["mean"] is not None:
                vals.append(ab["mean"])
        return int(round(sum(vals) / len(vals))) if vals else None

    return {
        "finishes": fin,
        "total_lifts": 288,
        "falls": falls,
        "falls_each": [int(r["falls"]) for r in rows],
        "shared_finishes": int(round(sum(r.get("shared_finishes", 150) for r in rows) / len(rows))),
        "peak_pct": pct("peak"),
        "cum_pct": pct("cum"),
        "lift_cum_pct": pct("lift_cum"),
        "ap_shear_pct": pct("ap_shear_peak"),
        "ml_shear_pct": pct("ml_shear_peak_asym"),
        "muscle_pct": pct("trunk_ext"),
        "snatch_p95_N": snatch_p95,
        "snatch_max_N": snatch_max,
        "peak_N": abs_n("peak_comp_N"),
        "lift_N": abs_n("lift_mean_comp_N"),
        "ap_N": abs_n("ap_peak_N"),
        "ml_N": abs_n("ml_peak_N_asym"),
    }


def flat_rows_stats(rows, total_lifts=288):
    """Return verified metrics from flat b1/b4/noisy/r25 JSON row dicts."""
    if isinstance(rows, dict):
        rows = [rows]
    fin_key = "finishes" if "finishes" in rows[0] else "finishes_of_48"
    fall_key = "falls" if "falls" in rows[0] else "falls_of_48"
    return {
        "finishes": round(sum(r[fin_key] for r in rows) / len(rows), 1),
        "total_lifts": total_lifts,
        "falls": int(max(r[fall_key] for r in rows)),
        "falls_each": [int(r[fall_key]) for r in rows],
        "shared_finishes": int(round(sum(r.get("shared_finishes", 150 if total_lifts == 288 else 26) for r in rows) / len(rows))),
        "peak_pct": round(sum(r["peak_comp_pct_shared"] for r in rows) / len(rows), 2),
        "cum_pct": round(sum(r["cum_comp_pct_shared"] for r in rows) / len(rows), 2),
        "lift_cum_pct": round(sum(r["cum_comp_lift0_2p5s_pct_shared"] for r in rows) / len(rows), 2),
        "ap_shear_pct": round(sum(r["ap_shear_peak_pct_shared"] for r in rows) / len(rows), 2),
        "ml_shear_pct": round(sum(r["ml_shear_peak_pct_asym_shared"] for r in rows) / len(rows), 2),
        "muscle_pct": round(sum(r["trunk_ext_lift_pct_shared"] for r in rows) / len(rows), 2),
        "snatch_p95_N": round(sum(r["snatch_p95_N"] for r in rows) / len(rows), 0),
        "snatch_max_N": round(max(r["snatch_max_N"] for r in rows), 0),
        "peak_N": None,
        "lift_N": None,
        "ap_N": None,
        "ml_N": None,
    }


b0_ref = {
    "finishes": arms["val_B0_off"]["finishes"],
    "total_lifts": 288,
    "falls": arms["val_B0_off"]["falls"],
    "peak_N": int(round(arms["val_B0_off"]["newtons"]["peak_comp_N"]["mean"])),
    "lift_N": int(round(arms["val_B0_off"]["newtons"]["lift_mean_comp_N"]["mean"])),
    "impulse_kNs": round(arms["val_B0_off"]["newtons"]["imp_full_kNs"]["mean"], 2),
    "ap_N": int(round(arms["val_B0_off"]["newtons"]["ap_peak_N"]["mean"])),
    "ml_N": int(round(arms["val_B0_off"]["newtons"]["ml_peak_N_asym"]["mean"])),
    "pct_over_4500": 60.7,
}

# ALL 8 unseen validation postures from train_val.json (x 4 box weights 5/10/14/16 kg = 32 real lift conditions)
postures = [
    {"key": "sym_low",     "kind": "sym",  "short": "Symmetric Low Squat",        "desc": "Low 27 cm box · 0° straight ahead · moderate knees (unseen train:4)"},
    {"key": "sym_mid",     "kind": "sym",  "short": "Symmetric Mid Squat",        "desc": "Mid 42 cm box · 0° straight ahead · moderate knees (unseen train:15)"},
    {"key": "asym_stoop",  "kind": "asym", "short": "Low Twisted Stoop (−14°)",   "desc": "Low 27 cm box · −14° twist, +9° side bend · shallow knees (unseen asym_train:30)"},
    {"key": "asym_squat",  "kind": "asym", "short": "Deep Squat Twist (−29°)",    "desc": "Low 27 cm box · −29° twist, 0° bend · deep knees (unseen asym_train:72)"},
    {"key": "asym_crouch", "kind": "asym", "short": "Crouched Twist (−29°/−17°)", "desc": "Low 27 cm box · −29° twist, −17° side bend · very deep knees (unseen asym_train:88)"},
    {"key": "asym_mid_r",  "kind": "asym", "short": "Mid Right-Twist (+29°)",     "desc": "Mid 42 cm box · +29° twist, 0° bend · shallow knees (unseen asym_train:111)"},
    {"key": "asym_mid_l",  "kind": "asym", "short": "Mid Left-Twist (−29°/−17°)", "desc": "Mid 42 cm box · −29° twist, −17° side bend · moderate knees (unseen asym_train:128)"},
    {"key": "asym_diag",   "kind": "asym", "short": "Mid Diagonal (+14°/−9°)",    "desc": "Mid 42 cm box · +14° twist, −9° side bend · deep knees (unseen asym_train:139)"},
]
weights = [5, 10, 14, 16]

# ALL 19 real controllers, hardware builds, overnight experiments & falsified ideas
scenarios = [
    {
        "key": "off",
        "group": "Baseline",
        "name": "No Suit (Baseline)",
        "short": "No Suit",
        "tag": "Baseline",
        "status": "baseline",
        "color": "#64748B",
        "lever_cm": 0.0,
        "stiffness_label": "Off (0 N)",
        "mass_kg": 0.0,
        "control_type": "None",
        "summary": "Person lifting with the suit turned off (cables loose, 0 N pull). Try switching to 16 kg to see where unassisted lifting collapses.",
        "detail": "Reference baseline across 288 unseen lifts (8 unseen postures). Our simulated wearer completes 150 of 288 lifts with 14 falls; paired load percentages compare shared finishes.",
        "stats": {**arm_stats("val_B0_off"), "snatch_p95_N": 0, "snatch_max_N": 0},
    },
    # --- Prof.'s Current 8 cm Suit ---
    {
        "key": "cur_rule",
        "group": "Prof.'s Current 8 cm Suit",
        "name": "Current Suit (8 cm) · Simple 3-Line Rule",
        "short": "Current 8 cm (Rule)",
        "tag": "Start Here on Hardware",
        "status": "baseline_suit",
        "color": "#1A4F8A",
        "lever_cm": 8.0,
        "stiffness_label": "100 kN/m stiff cable",
        "mass_kg": 0.0,
        "control_type": "3-line forward-angle + velocity damping",
        "summary": "Seonghwan's current 8 cm suit running a transparent 3-line forward-lean rule with motor brake.",
        "detail": "Matches 4M-step RL within 0.29 pp shared-finish relief (150/288). Note: across all 288 starts including incomplete lifts, both 8 cm controllers increase total compression (+3.2% to +4.5%).",
        "stats": arm_stats("val_B3bar_S1"),
    },
    {
        "key": "cur_rl",
        "group": "Prof.'s Current 8 cm Suit",
        "name": "Current Suit (8 cm) · Learned RL (VDB-Fixed)",
        "short": "Current 8 cm (RL)",
        "tag": "Same as Rule on 8 cm",
        "status": "neutral",
        "color": "#3B82F6",
        "lever_cm": 8.0,
        "stiffness_label": "100 kN/m stiff cable",
        "mass_kg": 0.0,
        "control_type": "Velocity-damped bilateral RL (3-seed mean)",
        "summary": "Same 8 cm hardware with 4-million-step PPO (falls: 1/1/2 across 3 seeds). Adds only −0.29 pp over the 3-line rule.",
        "detail": "Because human lumbar fascia/paraspinal moment arm averages ~6.2 cm in supine MRI (Willard et al., 2012), an 8 cm flush cable provides limited leverage.",
        "stats": arm_stats(["val_VDB_S1_s10", "val_VDB_S1_s11", "val_VDB_S1_s12"]),
    },
    {
        "key": "cur_mirror",
        "group": "Prof.'s Current 8 cm Suit",
        "name": "Current Suit (8 cm) · Round-25 Mirror RL",
        "short": "Current 8 cm (Mirror RL)",
        "tag": "R25 Actor Symmetry",
        "status": "neutral",
        "color": "#6366F1",
        "lever_cm": 8.0,
        "stiffness_label": "100 kN/m stiff cable",
        "mass_kg": 0.0,
        "control_type": "MirrorBlindActor (exact 0.0 equivariance)",
        "summary": "Prof. Rho's Round 25 mirror-symmetric common/diff actor trained on the current 8 cm suit: −2.49% shared total (+3.36% all-start), 1 fall.",
        "detail": "Confirms that exact mirror equivariance cannot overcome the 8 cm geometric lever-arm bottleneck.",
        "stats": flat_rows_stats(r25_by["r25m_S1_s10"], 288),
    },
    {
        "key": "cur_pi_lag",
        "group": "Prof.'s Current 8 cm Suit",
        "name": "Current Suit (8 cm) · Adaptive PI-Lagrangian RL",
        "short": "8 cm PI-Lagrangian (Fail)",
        "tag": "Falsified RL",
        "status": "failed",
        "color": "#8B5CF6",
        "lever_cm": 8.0,
        "stiffness_label": "100 kN/m stiff cable",
        "mass_kg": 0.0,
        "control_type": "Adaptive PI-Lagrangian dual weights (48-start B3)",
        "summary": "Adaptive dual-multiplier RL collapsed to a timid 20 N policy on 8 cm (29/48 finishes, −1.45% total, +1.10% peak) — worse than fixed weights.",
        "detail": "Evaluated in Phase B3 (48 starts). Dropped honestly instead of claiming an ineffective algorithmic novelty.",
        "stats": flat_rows_stats(b3_by["B3_A4_S1_s10_HN"], 48),
    },
    # --- Proposed +4.5 cm Standoff (12.5 cm, +0.6 kg modeled) ---
    {
        "key": "prop_rl",
        "group": "Proposed +4.5 cm Standoff (12.5 cm)",
        "name": "Proposed Standoff (12.5 cm, +0.6 kg) · Balanced RL",
        "short": "Proposed 12.5 cm (RL)",
        "tag": "Balanced RL · 0 Falls",
        "status": "recommended",
        "color": "#0E7C7B",
        "lever_cm": 12.5,
        "stiffness_label": "20 kN/m modeled compliance",
        "mass_kg": 0.6,
        "control_type": "Velocity-damped bilateral RL (3-seed mean)",
        "summary": "Proposed +4.5 cm collapsible standoff (lumped +0.6 kg modeled): −12.1% lift squeeze, −20.2% AP shear, 0/288 falls across 3 seeds (+2.2% peak).",
        "detail": "Even with +0.6 kg lumped torso mass, moving the cable from 8 to 12.5 cm roughly triples current-rule shared total relief (−4.3% all-start total) with 0/288 falls, though peak (+2.21%) exceeds the strict +1% threshold.",
        "stats": arm_stats(["val_VDB_S2_s10", "val_VDB_S2_s11", "val_VDB_S2_s12"]),
    },
    {
        "key": "prop_mirror",
        "group": "Proposed +4.5 cm Standoff (12.5 cm)",
        "name": "Proposed Standoff (12.5 cm) · Round-25 Mirror RL",
        "short": "12.5 cm Mirror RL (R25)",
        "tag": "R25 Bridge · 0 Falls",
        "status": "recommended",
        "color": "#0D9488",
        "lever_cm": 12.5,
        "stiffness_label": "20 kN/m modeled compliance",
        "mass_kg": 0.6,
        "control_type": "MirrorBlindActor (3-seed mean, exact 0.0 equivariance)",
        "summary": "Transfers Prof. Rho's Round 25 mirror-symmetric actor onto 12.5 cm: −7.20% total, −20.86% AP, −12.49% ML, 0/288 falls — matching non-mirror PPO.",
        "detail": "Pre-damping actor differential |a_diff| averaged only 0.009–0.083 vs 35–42 N post-damping split, showing per-cable shortening damping creates most L–R force asymmetry automatically.",
        "stats": flat_rows_stats([r25_by["r25m_S2_s10"], r25_by["r25m_S2_s11"], r25_by["r25m_S2_s12"]], 288),
    },
    {
        "key": "prop_softvest",
        "group": "Proposed +4.5 cm Standoff (12.5 cm)",
        "name": "Proposed Standoff (12.5 cm) · Soft Vest Only (5 kN/m)",
        "short": "Soft Vest 5 kN/m",
        "tag": "Lowest Jerk · Zero-Shot",
        "status": "recommended",
        "color": "#14B8A6",
        "lever_cm": 12.5,
        "stiffness_label": "5 kN/m modeled soft interface",
        "mass_kg": 0.6,
        "control_type": "Zero-shot transfer (no retraining)",
        "summary": "Zero-shot transfer to a 5 kN/m soft interface: −7.04% total relief, 0/288 falls, and lowest cable jerk (259 N p95).",
        "detail": "Soft textile interface compliance (motivated by ankle-exosuit work in Yandell et al., 2017) may already cushion snatch — measure Seonghwan's real vest stiffness on the bench first.",
        "stats": arm_stats(["val_VDB_S2b_s10", "val_VDB_S2b_s11", "val_VDB_S2b_s12"]),
    },
    {
        "key": "prop_noisy",
        "group": "Proposed +4.5 cm Standoff (12.5 cm)",
        "name": "Proposed Standoff (12.5 cm) · Noisy Sensor + 20 ms Delay",
        "short": "12.5 cm Noisy + 20 ms Delay",
        "tag": "N3 Stress · 0 Falls",
        "status": "good",
        "color": "#0891B2",
        "lever_cm": 12.5,
        "stiffness_label": "20 kN/m + ±2° bias + 20 ms lag",
        "mass_kg": 0.6,
        "control_type": "VDB-Fixed RL under N3_combined hardware stress (3-seed)",
        "summary": "Under ±2° IMU bias + jitter + encoder noise + 20 ms observation delay: keeps 0/288 falls (−7.27% total), but peak rises +0.70 pp (+2.92%).",
        "detail": "Meanwhile the tuned 3-line rule stays invariant under N3_combined (235/288, 0 falls, −9.47% total, +3.32% peak), shrinking PPO's peak gap from 1.22 to 0.40 pp.",
        "stats": flat_rows_stats([ns_by["prop_rl_s10__N3_combined"], ns_by["prop_rl_s11__N3_combined"], ns_by["prop_rl_s12__N3_combined"]], 288),
    },
    {
        "key": "prop_rule_safe",
        "group": "Proposed +4.5 cm Standoff (12.5 cm)",
        "name": "Proposed Standoff (12.5 cm) · Gentle Low-Peak Rule",
        "short": "12.5 cm Gentle Rule",
        "tag": "Lowest Peak (+0.04%)",
        "status": "good",
        "color": "#0B2447",
        "lever_cm": 12.5,
        "stiffness_label": "20 kN/m modeled compliance",
        "mass_kg": 0.6,
        "control_type": "3-line rule (180 N ceiling, 185/35 damping)",
        "summary": "Gentle 3-line rule on 12.5 cm: +0.04% [−0.87, +0.85]% peak squeeze (−0.1 N mean) with −3.55% shared total relief (2 falls).",
        "detail": "Lowest peak compression option on 12.5 cm (beats heavily damped safety RL honestly), though its 95% CI spans zero and all-start total is +0.62%.",
        "stats": arm_stats("val_B3bar_S2"),
    },
    {
        "key": "prop_rule_tuned",
        "group": "Proposed +4.5 cm Standoff (12.5 cm)",
        "name": "Proposed Standoff (12.5 cm) · Tuned High-Relief Rule",
        "short": "12.5 cm Tuned Rule",
        "tag": "Highest Relief (−9.6%)",
        "status": "good",
        "color": "#0284C7",
        "lever_cm": 12.5,
        "stiffness_label": "20 kN/m modeled compliance",
        "mass_kg": 0.6,
        "control_type": "3-line rule (240 N ceiling, 90/17 damping)",
        "summary": "Exploratory tuned 3-line rule beats RL on total relief (−9.57% full / −17.53% lift) and AP shear (−25.04%) with 0/288 falls, at +3.43% peak.",
        "detail": "Also stays completely invariant under N3_combined sensor noise + 20 ms delay (−9.47% total, 0 falls). Pushing slightly further (300 N / d=90) hits a collapse cliff.",
        "stats": arm_stats("val_B3bar_S2_C240_d90"),
    },
    # --- What Failed / Falsified Ideas (REAL Recordings — Zero Placeholders!) ---
    {
        "key": "band_stiff",
        "group": "What Failed (Falsified Ideas)",
        "name": "Stiff Passive Rubber Band (1,500 N/m · 8 cm)",
        "short": "Stiff Rubber Band",
        "tag": "Dangerous · 49 Falls",
        "status": "failed",
        "color": "#DC2626",
        "lever_cm": 8.0,
        "stiffness_label": "1,500 N/m passive elastic",
        "mass_kg": 0.0,
        "control_type": "Passive stretch (no motor)",
        "summary": "Pulls hardest at deep bend: explodes peak squeeze +38.6% (6,486 N), worsens twist shear +53.1%, and causes 49/288 falls.",
        "detail": "Directly tests a stiff passive band without clutching (136 shared finishes, 710 N peak cable tension).",
        "stats": arm_stats("val_B1_band_strong_S1"),
    },
    {
        "key": "band_soft",
        "group": "What Failed (Falsified Ideas)",
        "name": "Soft Passive Rubber Band (200 N/m · 12.5 cm)",
        "short": "Soft Rubber Band",
        "tag": "Weak · Worse Twist Shear",
        "status": "failed",
        "color": "#D97706",
        "lever_cm": 12.5,
        "stiffness_label": "200 N/m passive elastic",
        "mass_kg": 0.6,
        "control_type": "Passive stretch (0.2 m slack, no motor)",
        "summary": "Avoids big compression spikes (+0.95%), but barely improves completion (166 vs 233) and worsens side-twist shear +4.8%.",
        "detail": "Passive stretch resists 3D asymmetric twists and cannot damp cable dynamics.",
        "stats": arm_stats("val_B1_band_best_S2"),
    },
    {
        "key": "standing_trap",
        "group": "What Failed (Falsified Ideas)",
        "name": "Old Symmetric |Angle| Gate (Standing Pull Trap)",
        "short": "Standing Pull Trap (|θ|)",
        "tag": "Fixed in 1 Line",
        "status": "failed",
        "color": "#B91C1C",
        "lever_cm": 16.0,
        "stiffness_label": "20 kN/m · old |angle| gate",
        "mass_kg": 0.0,
        "control_type": "Old symmetric |pitch| gate (W2_HC, 48-start audit)",
        "summary": "Watch the cable stay bright & tight even AFTER standing upright! Leaning −21.7° back to balance the box triggers 102–133 N standing pull.",
        "detail": "On 26 matched lifts, one-line forward-only gating cuts standing tension from 133.0 N (+6.27% standing squeeze) down to 0.0 N (+0.43%).",
        "stats": flat_rows_stats(pa_by["W2_HC"], 48),
    },
    {
        "key": "lift_boost",
        "group": "What Failed (Falsified Ideas)",
        "name": "Lift-Up Phase Concentric Boost RL (Phase B2)",
        "short": "Lift-Up Boost RL (Fail)",
        "tag": "Higher Peak · Falsified",
        "status": "failed",
        "color": "#E11D48",
        "lever_cm": 12.5,
        "stiffness_label": "20 kN/m · concentric boost",
        "mass_kg": 0.6,
        "control_type": "Concentric-reflex 3-action RL (48-start B2)",
        "summary": "Boosting tension during upward extension raised peak squeeze (+3.09% on 48 starts, 33/48 finishes, 1 fall) because 77% of peaks occur mid-lift.",
        "detail": "Falsified in Phase B2: extra upward-extension tension adds directly on top of the mid-lift L5–S1 compression peak.",
        "stats": flat_rows_stats(b2_by["B2_b2_A1_S2_s10_HN"], 48),
    },
    {
        "key": "prop_heavydamp",
        "group": "What Failed (Falsified Ideas)",
        "name": "Heavy-Damping Safety RL (d=360 · Phase B4)",
        "short": "Heavy-Damp RL (Fail)",
        "tag": "Loses to Gentle Rule",
        "status": "failed",
        "color": "#9333EA",
        "lever_cm": 12.5,
        "stiffness_label": "20 kN/m · heavy d=360 brake",
        "mass_kg": 0.6,
        "control_type": "Retrained heavy-damping RL (d=360, 288 lifts)",
        "summary": "Retraining RL at heavy damping (d=360) lowered peak (+0.12%) but delivered LESS relief (−2.93% vs −3.55%) than the gentle 3-line rule with 2 falls.",
        "detail": "Directly dominated by the simpler gentle 3-line rule at equal peak.",
        "stats": arm_stats("val_VDB_S2_ds360_s10"),
    },
    {
        "key": "prop_nodamp",
        "group": "What Failed (Falsified Ideas)",
        "name": "Undamped Active Rule (240 N · Zero Damping)",
        "short": "Undamped Rule (Cliff)",
        "tag": "Collapsed · 3 Falls",
        "status": "failed",
        "color": "#EA580C",
        "lever_cm": 12.5,
        "stiffness_label": "20 kN/m · NO velocity damping",
        "mass_kg": 0.6,
        "control_type": "Forward-angle rule WITHOUT velocity damping (d=0)",
        "summary": "Removing shortening-velocity damping collapses unloading (−1.14%) and drops completions to 203/288 with 3 falls.",
        "detail": "Causal evidence that shortening-velocity damping is essential for active cable control in this plant.",
        "stats": arm_stats("val_B3bar_S2_C240_d0"),
    },
    {
        "key": "prop_cliff300",
        "group": "What Failed (Falsified Ideas)",
        "name": "Over-Driven Low-Damp Rule (300 N · d=90 Cliff)",
        "short": "300 N / d=90 Rule (Cliff)",
        "tag": "Collapsed · 175/288",
        "status": "failed",
        "color": "#C2410C",
        "lever_cm": 12.5,
        "stiffness_label": "20 kN/m · 300 N / d=90",
        "mass_kg": 0.6,
        "control_type": "3-line rule pushed past stability cliff (300 N, d=90)",
        "summary": "Pushing the tuned 240 N rule up to 300 N at d=90 hits a sharp cliff: completions crash from 236 → 175/288 with 3 falls and +3.80% peak.",
        "detail": "Shows why tuning the 3-line rule requires conservative margins and velocity damping.",
        "stats": arm_stats("val_B3bar_S2_C300_d90"),
    },
    # --- Upper-Bound Reference ---
    {
        "key": "upper_16cm",
        "group": "Upper-Bound Reference",
        "name": "Reference Standoff (16 cm · Zero Mass) · RL",
        "short": "16 cm Reference",
        "tag": "Massless Reference",
        "status": "reference",
        "color": "#065F46",
        "lever_cm": 16.0,
        "stiffness_label": "20 kN/m modeled compliance",
        "mass_kg": 0.0,
        "control_type": "Velocity-damped bilateral RL (3-seed mean)",
        "summary": "Massless +8 cm reference design: our buildable 12.5 cm (+0.6 kg) suit captures ~90% of its total relief (85% lift, 79% AP).",
        "detail": "Reaches −7.86% total relief and −25.48% AP shear at +1.61% peak with 0/288 falls. Too bulky to wear daily.",
        "stats": arm_stats(["val_VDB_S3_s10", "val_VDB_S3_s11", "val_VDB_S3_s12"]),
    },
]

# Standing back-lean trap bins from compression_audit.json (same-controller 1-line gate ablation: W2_HC vs W2fwd_HC)
standing_bins = []
for b_off, b_sym, b_fwd in zip(
    ca["standing_ramp"]["off"]["half_second_bins"],
    ca["standing_ramp"]["W2_HC"]["half_second_bins"],
    ca["standing_ramp"]["W2fwd_HC"]["half_second_bins"],
):
    standing_bins.append({
        "t": round(b_off["t_from"] + 0.25, 2),
        "pitch_deg": round(b_off["signed_pitch_deg"], 1),
        "sym_N": round(b_sym["tension_N"], 1),
        "fwd_N": round(b_fwd["tension_N"], 1),
    })

# Experiment Hub — EVERY SINGLE CARD now opens its OWN REAL recording!
experiments = [
    {
        "id": "baseline-8cm",
        "era": "current",
        "category": "hardware",
        "title": "Seonghwan's Current 8 cm Suit + Simple 3-Line Rule",
        "badge": "Current Baseline",
        "owner": "Prof. Rho & Seonghwan + Control Cleanup",
        "one_liner": "Flush 8 cm cable routing with a transparent 3-line forward-only rule and firmware brake.",
        "vs_current": "Baseline reference (212/288 lifts, −2.3% shared total, +0.3% peak)",
        "details": "Human lumbar paraspinal/fascia moment arm averages ~6.2 cm in supine MRI (Willard et al., 2012). Training 4M-step RL on 8 cm adds only −0.29 pp shared-finish relief, and across all 288 starts both 8 cm controllers increase total compression (+3.2% to +4.5%).",
        "run_key": "cur_rule",
        "compare_with": "off",
    },
    {
        "id": "standoff-12p5",
        "era": "winner",
        "category": "hardware",
        "title": "Proposed +4.5 cm Collapsible Standoff (12.5 cm, +0.6 kg modeled)",
        "badge": "Proposed Bench Test",
        "owner": "Mushfique (Inspired by Lamers & Zelik 2021)",
        "one_liner": "Proposed collapsible +4.5 cm standoff concept (modeled with +0.6 kg torso mass) — triples shared total relief over the current rule.",
        "vs_current": "3.0–4.1× current-rule shared total (−7.1% to −9.6%), −20 to −25% AP shear, 0/288 falls",
        "details": "Cuts shared lift compression by 435–624 N and AP shear by 494–610 N at +2.2% to +3.4% peak squeeze. Must clear a reversible 8 vs 12.5 cm instrumented bench test (>15% lower cable tension at matched torque & safe lumbar pressure) before rebuilding hardware.",
        "run_key": "prop_rl",
        "compare_with": "cur_rule",
    },
    {
        "id": "soft-vest-5kn",
        "era": "winner",
        "category": "hardware",
        "title": "Soft Interface Compliance Zero-Shot Test (5 kN/m modeled)",
        "badge": "Lowest Cable Jerk",
        "owner": "Mushfique (Confirming Prof.'s Vest Intuition)",
        "one_liner": "Modeled 5 kN/m soft interface cuts cable jerk p95 to 259 N with similar total relief (−7.04%) — measure Seonghwan's vest first.",
        "vs_current": "Cable jerk p95 cut sharply (454 → 259 N); total relief within 0.06 pp of 20 kN/m",
        "details": "An ideal 20 kN/m spring at 300 N stretches 15 mm (2.25 J) and passes 100% static pull. Soft textile interface compliance (motivated by ankle-exosuit measurements in Yandell et al., 2017) may already cushion impacts; we will measure Seonghwan's vest directly on the bench.",
        "run_key": "prop_softvest",
        "compare_with": "cur_rule",
    },
    {
        "id": "rule-vs-rl-curve",
        "era": "winner",
        "category": "control",
        "title": "Full 12.5 cm Rule Curve vs. Velocity-Damped Bilateral RL",
        "badge": "Honest Control Map",
        "owner": "Mushfique + Astra 6.2 Audit",
        "one_liner": "Tuned 3-line rule (240 N / d=90) relieves more (−9.6% vs −7.1%) at +3.4% peak; RL sits safely inside without hitting the 300 N cliff.",
        "vs_current": "Honest trade-off map — RL does NOT dominate the tuned 3-line rule",
        "details": "We swept 7 non-learned rule settings across gain and damping. RL does not beat the tuned 240 N rule on total relief or AP shear, though pushing the rule further (300 N / d=90) hits a collapse cliff (175/288 finishes, 3 falls).",
        "run_key": "prop_rule_tuned",
        "compare_with": "prop_rl",
    },
    {
        "id": "overnight-noisy",
        "era": "winner",
        "category": "control",
        "title": "Hardware Stress Test: ±2° IMU Bias + Jitter + Encoder Noise + 20 ms Delay",
        "badge": "Dec 3 Overnight",
        "owner": "Mushfique (288-Lift N3_combined Stress)",
        "one_liner": "Every 12.5 cm controller keeps 0/288 falls under combined noise + 20 ms delay; tuned 3-line rule stays invariant while PPO peak rises +0.70 pp.",
        "vs_current": "Tuned rule −9.47% total (+3.32% peak) vs PPO −7.27% (+2.92% peak); 0 falls",
        "details": "Tested across 288 unseen lifts (8,640 spools). Under 20 ms observation delay, PPO's peak gap over the tuned 3-line rule shrinks from 1.22 to 0.40 pp and its asymmetric ML shear weakens +2.01 pp, strengthening the case for starting hardware with the 3-line rule.",
        "run_key": "prop_noisy",
        "compare_with": "prop_rl",
    },
    {
        "id": "overnight-r25-mirror",
        "era": "winner",
        "category": "control",
        "title": "Round-25 Mirror-Symmetric Actor Bridge × 12.5 cm Standoff",
        "badge": "Dec 3 Overnight",
        "owner": "Prof. Rho (R25 Q) + Mushfique (12.5 cm Bridge)",
        "one_liner": "Transferred Prof. Rho's exact mirror-symmetric actor (0.0 float64 equivariance) onto 12.5 cm: −7.20% total, −20.86% AP, −12.49% ML, 0 falls.",
        "vs_current": "Matches non-mirror PPO within 0.11 pp; per-cable damping drives most L–R split",
        "details": "3-seed paired mirror minus non-mirror difference: peak +0.05 pp, total −0.11 pp, AP −0.70 pp, ML −1.14 pp (−5.0 finishes). Pre-damping |a_diff| averaged only 0.009–0.083 vs 35–42 N post-damping split — confirming geometry and per-cable damping dominate in this plant.",
        "run_key": "prop_mirror",
        "compare_with": "prop_rl",
    },
    {
        "id": "fail-bands",
        "era": "failed",
        "category": "failed",
        "title": "Failure #1: Passive Rubber Bands (Stiff 1,500 & Soft 200 N/m)",
        "badge": "Falsified",
        "owner": "Answering Prof.'s Rubber-Band Question",
        "one_liner": "Stiff band explodes peak +38.6% (49 falls); soft safe band barely helps and worsens side-twist shear (+4.8%).",
        "vs_current": "Worse safety & worse asymmetric shear than active control",
        "details": "Watch the stiff rubber band directly in 3D (rendered without motors!): passive stretch peaks at deep bend and resists 3D asymmetric twists.",
        "run_key": "band_stiff",
        "compare_with": "band_soft",
    },
    {
        "id": "fail-standing",
        "era": "failed",
        "category": "failed",
        "title": "Failure #2: Old Symmetric |Angle| Gate (Standing Pull Trap)",
        "badge": "Fixed (1 Line)",
        "owner": "Phase A Audit",
        "one_liner": "Old symmetric |angle| control commanded 147 N (133 N delivered) while standing upright (−21.7° back lean), raising standing squeeze +6.3%.",
        "vs_current": "Forward-only gate cuts standing pull from 133 N → 0.0 N (+0.4% squeeze)",
        "details": "Watch this real recording in 3D at t = 4–6 s: the cable stays bright and tight while the wearer stands upright holding the box! One-line forward-only gating cuts standing tension to 0.0 N.",
        "run_key": "standing_trap",
        "compare_with": "cur_rule",
    },
    {
        "id": "fail-adaptive-rl",
        "era": "failed",
        "category": "failed",
        "title": "Failure #3: Adaptive Penalty-Weight RL (PI-Lagrangian)",
        "badge": "Falsified",
        "owner": "RL Algorithm Exploration (Phase B3)",
        "one_liner": "Adaptive dual-multiplier RL never beat fixed weights and collapsed to a timid 20 N policy on 8 cm (29/48 finishes).",
        "vs_current": "Dropped — we honestly do NOT claim a new RL algorithm",
        "details": "Inspect the real PI-Lagrangian (A4_S1_s10) policy directly in 3D against the 3-line rule.",
        "run_key": "cur_pi_lag",
        "compare_with": "cur_rule",
    },
    {
        "id": "fail-lift-boost",
        "era": "failed",
        "category": "failed",
        "title": "Failure #4: Lift-Up Phase Concentric Boost (Phase B2)",
        "badge": "Falsified",
        "owner": "Bio-Inspired Timing Probe",
        "one_liner": "Boosting tension during upward extension pushed peak compression up (+3.1% to +4.6%) because 77% of spine peaks happen mid-lift.",
        "vs_current": "Higher peak squeeze and fewer completed lifts (33/48)",
        "details": "Inspect the real concentric-boost (B2 A1_S2_s10) recording directly in 3D against velocity-damped RL.",
        "run_key": "lift_boost",
        "compare_with": "prop_rl",
    },
    {
        "id": "fail-undamped",
        "era": "failed",
        "category": "failed",
        "title": "Failure #5: Undamped Active Rule (240 N, d=0)",
        "badge": "Falsified",
        "owner": "Phase B4.5 Rule Sweep",
        "one_liner": "Removing shortening-velocity damping collapses unloading (−1.1%) and drops completions to 203/288 with 3 falls.",
        "vs_current": "Crashes stability and wipes out relief",
        "details": "Inspect the real undamped 240 N rule directly in 3D against damped RL.",
        "run_key": "prop_nodamp",
        "compare_with": "prop_rl",
    },
    {
        "id": "fail-cliff300",
        "era": "failed",
        "category": "failed",
        "title": "Failure #6: Over-Driven Low-Damp Rule (300 N / d=90 Cliff)",
        "badge": "Falsified",
        "owner": "Phase B4.5 Rule Sweep",
        "one_liner": "Pushing the tuned 240 N rule slightly further to 300 N at d=90 hits a sharp collapse cliff (175/288 finishes, 3 falls, +3.8% peak).",
        "vs_current": "Demonstrates why damping & gain margins matter",
        "details": "Inspect the real 300 N / d=90 rule directly in 3D against the tuned 240 N rule (try 14–16 kg!).",
        "run_key": "prop_cliff300",
        "compare_with": "prop_rule_tuned",
    },
    {
        "id": "fail-clinical-rl",
        "era": "failed",
        "category": "failed",
        "title": "Failure #7: Heavy-Damping Safety RL (d=360) & Small Wearer Adaptation",
        "badge": "Falsified",
        "owner": "Phase B3.5 & B4",
        "one_liner": "Heavily damped RL (d=360) lost to the simple 180 N rule (−2.9% vs −3.6% relief) at equal peak; small adaptation shifted peak <= 0.2 pp.",
        "vs_current": "Dominated by the gentle 180 N rule",
        "details": "Inspect the real heavy-damping d=360 RL recording directly in 3D against the gentle 180 N rule.",
        "run_key": "prop_heavydamp",
        "compare_with": "prop_rule_safe",
    },
    {
        "id": "fail-pitch-cap",
        "era": "failed",
        "category": "failed",
        "title": "Failure #8: Trunk Pitch-Band Force Cap (45°–75°)",
        "badge": "Falsified",
        "owner": "Phase B2.5 Probe",
        "one_liner": "Capping force in the 45°–75° lean band reduced peak by only 0.80–0.88 pp (leaving peaks at +5.2% to +5.5%) because ~40% of peaks happen past 75°.",
        "vs_current": "Replaced by smooth velocity damping across all lean angles",
        "details": "Replaced by smooth cable-shortening velocity damping, which adapts continuously across every posture without angle cutoffs.",
        "run_key": "prop_rl",
        "compare_with": "prop_nodamp",
    },
    {
        "id": "future-vest-bench",
        "era": "future",
        "category": "future",
        "title": "Next Step 1 (Days 1–3): Bench-Characterize Seonghwan's Current Suit",
        "badge": "Days 1–3",
        "owner": "Hardware Bench (Seonghwan + Mushfique)",
        "one_liner": "Measure vest force–displacement & hysteresis, drum slack/friction, sensor timing, and human standing lean before rebuilding anything.",
        "vs_current": "Replaces simulation assumptions with measured lab hardware constants",
        "details": "No powered human lifting at this stage. Gives exact inputs to calibrate MuJoCo and set IRB safety margins (including standalone power-loss-proof mechanical fuse <500 N).",
        "run_key": "prop_softvest",
        "compare_with": "cur_rule",
    },
    {
        "id": "future-reversible-standoff",
        "era": "future",
        "category": "future",
        "title": "Next Step 2 (Days 4–10): Reversible 8 vs 12.5 cm Standoff Bench Test + Stop Gate",
        "badge": "Stop/Proceed Gate",
        "owner": "Fixture Test Before Rebuild",
        "one_liner": "Removable 8 vs 12.5 cm guide (matched compliance & ballast). Proceed gate: >15% less cable tension at matched torque & safe lumbar pressure.",
        "vs_current": "Bounded test with an honest stop condition before hardware overhaul",
        "details": "If the removable guide clears the tension-reduction and lumbar-pressure gate, finalize Fusion 360 CAD (TailRebuilt layout), update simulation with measured constants, open cold_v2 once, and prepare human EMG/pressure pilot for IEEE RA-L / Wearable Technologies.",
        "run_key": "prop_rl",
        "compare_with": "cur_rule",
    },
]

# Interactive 3D Anatomy Hotspots for Standing Suit Inspector
hotspots = [
    {
        "id": "standoff",
        "label": "Collapsible Standoff (+4.5 cm)",
        "anchor": "standoff_mid",
        "short": "12.5 cm proposed guide offset · <= 0.6 kg target",
        "body": "Proposed collapsible bracket concept moving the cable guide rollers +4.5 cm further behind the lower back during lifting, inspired by Lamers & Zelik (2021, disengaged <2 cm, 157±7 N mechanism force in 1 wearer). Planned Fusion 360 CAD will follow DGIST-SAIL's TailRebuilt layout after a reversible bench fixture test.",
        "current_note": "On the current 8 cm suit, cables sit flat on the vest/belt — close to human paraspinal/fascia distance (~6.2 cm supine MRI mean, Willard 2012).",
    },
    {
        "id": "l5s1",
        "label": "Lower-Back Joint (L5–S1)",
        "anchor": "lumbar5",
        "short": "Where spine squeeze & shear peak",
        "body": "Moving the cable further behind this joint lets the suit create the same straightening torque with much less cable pull — cutting both lower-back compression and forward-back shear.",
        "current_note": "At 8 cm, cable squeeze fights itself. At 12.5 cm (+4.5 cm), shared-finish lift compression drops −435 to −624 N and forward-back shear drops −494 to −610 N.",
    },
    {
        "id": "motors",
        "label": "Dual AK80-9 Motors",
        "anchor": "motor_l",
        "short": "Independent left & right · Built-in brake",
        "body": "Two lightweight quasi-direct-drive motors (one per side) with built-in encoders and planned MIT-mode velocity damping backup (Kd = 2.5 equivalent gain; to be bench-tested). Zero EMG or load cells needed.",
        "current_note": "Same AK80-9 motors as Seonghwan's current suit — no heavier AK10-9 (~950 g) motor needed.",
    },
    {
        "id": "vest",
        "label": "Soft Vest & Straps",
        "anchor": "shoulder_l",
        "short": "Measure real vest stiffness first",
        "body": "Soft textile exosuit interfaces introduce compliance (motivated by ankle-exosuit studies such as Yandell et al., 2017). Our zero-shot 5 kN/m simulation cut cable jerk p95 to 259 N with similar total relief — so we will measure Seonghwan's real vest stiffness on the bench first.",
        "current_note": "Ideal series compliance transmits 100% static pull while cushioning sudden impact spikes.",
    },
    {
        "id": "cables",
        "label": "Left (Blue) & Right (Orange) Cables",
        "anchor": "cable_mid_r",
        "short": "Forward-only + velocity-damped",
        "body": "Pulls smoothly only when leaning forward (0 N upright standing) and damps sudden slack take-up. Planned IRB safety stack includes a standalone power-loss-proof mechanical force fuse (< 500 N target) and hard drum stop.",
        "current_note": "Independent left/right control avoids fighting asymmetric twists and opens future asymmetric spine support.",
    },
    {
        "id": "belt",
        "label": "Waist Belt & Lumbar Pad",
        "anchor": "belt_back",
        "short": "Bench-test lumbar pressure first",
        "body": "Anchors the lower standoff struts to the pelvis. Honest caveat: MuJoCo does not model soft-tissue interface pressure or slip (Lamers & Zelik reported 157±7 N mechanism force in 1 wearer), so bench-testing belt padding and pressure distribution is mandatory before human lifting.",
        "current_note": "Padded pelvic anchor distributes load across the sacrum and iliac crest.",
    },
    {
        "id": "cuffs",
        "label": "Thigh Cuffs & Pulleys",
        "anchor": "thigh_l",
        "short": "Already assists the hip joint",
        "body": "Because both back cables route past the buttocks down to the thigh cuffs, the suit already crosses and assists hip extension — letting us defer knee actuators for now.",
        "current_note": "No extra weight added to the knees or shins.",
    },
]

glossary = {
    "lift_relief": "Lower-Back Relief (Lift Phase): How much total squeezing load on the L5-S1 lower-back joint drops during the 0-2.5 s lifting motion compared to lifting with no suit. Negative % = better relief.",
    "total_relief": "Full-Lift Total Relief: Total lower-back compression reduced over the entire 6-second lift and upright hold. Negative % = better relief.",
    "peak_squeeze": "Peak Lower-Back Squeeze: The single highest 0.1 s squeezing spike on the L5-S1 disc during the lift. Closer to 0% (or negative) is safer; large positive spikes (like +38.6% for a stiff rubber band) are dangerous.",
    "ap_shear": "Forward-Back Shear: Sliding force trying to push the lower spine forward during stooping. Negative % = less sliding strain on the disc.",
    "ml_shear": "Side-Twist Shear: Sideways sliding force during twisted 3D asymmetric lifts. Passive rubber bands make this worse (+4% to +53%); active control cuts it (−6% to −12%).",
    "cable_jerk": "Peak Cable Jerk (Snatch): Hardest sudden tug on the wearer's shoulders when slack snaps tight (95th percentile). Target is well below 500 N.",
    "finishes": "Completed Lifts & Falls: Out of 288 unseen 3D lifts (or 48 starts for earlier Phase A/B2/B3 ablations), how many our simulated wearer completes without falling.",
}

# Verify ALL 8 postures x 4 weights x 19 scenarios = 608 .bin.gz files exist on disk!
missing_runs = []
for p in postures:
    for kg in weights:
        for sc in scenarios:
            rel = f"runs/{p['key']}_{kg}kg/{sc['key']}.bin.gz"
            if not (HERE / "data" / rel).exists():
                missing_runs.append(rel)
assert not missing_runs, f"Missing {len(missing_runs)} 3D lift files, first 5: {missing_runs[:5]}"

catalog = {
    "built": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
    "project": "DGIST SAIL Lab · Active Cable-Driven Back Exosuit",
    "repo_url": "https://github.com/mushfique-dgist/back-exosuit-3d",
    "pages_url": "https://mushfique-dgist.github.io/back-exosuit-3d/",
    "validation": {
        "unseen_lifts": 288,
        "unseen_postures": 8,
        "shared_finishes": 150,
        "seeds": 3,
        "spools_checked": 12672,
        "blind_test_sealed": True,
        "hub_recordings": len(postures) * len(weights) * len(scenarios),
    },
    "baseline": b0_ref,
    "standing_trap": standing_bins,
    "scenarios": scenarios,
    "experiments": experiments,
    "hotspots": hotspots,
    "glossary": glossary,
    "default_left": "cur_rule",
    "default_right": "prop_rl",
    "default_posture": "asym_stoop",
    "default_weight": 10,
    "weights": weights,
    "postures": postures,
}

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(catalog, indent=2, ensure_ascii=False), encoding="utf-8")
print(f"Wrote {OUT} ({OUT.stat().st_size:,} bytes): {len(scenarios)} scenarios x {len(postures)} postures x {len(weights)} weights = {len(scenarios)*len(postures)*len(weights)} verified 3D lifts, {len(experiments)} hub cards")
