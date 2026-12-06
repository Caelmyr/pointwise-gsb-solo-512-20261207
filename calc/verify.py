"""Independent psychrometric check for the Dew Ledger handoff (run with python3 -I)."""
import itertools
import math

P = 101.325


def ps(t):
    return 0.61094 * math.exp(17.625 * t / (t + 243.04))


def ws(t, p=P):
    q = ps(t)
    return 0.621945 * q / (p - q)


def h(t, w):
    return 1.006 * t + w * (2501.0 + 1.86 * t)


def dew(t_w_p):
    t, w, p = t_w_p
    pv = p * w / (0.621945 + w)
    r = math.log(pv / 0.61094)
    return 243.04 * r / (17.625 - r)


def cool(m, t, w, target, p=P):
    w2 = min(w, ws(target, p))
    water = m * (w - w2)
    liq = 4.186 * target * water
    heat = m * (h(t, w) - h(target, w2)) - liq
    return target, w2, water, heat, liq


def mix(m1, t1, w1, m2, t2, w2, p=P):
    m = m1 + m2
    w = (m1 * w1 + m2 * w2) / m
    hbar = (m1 * h(t1, w1) + m2 * h(t2, w2)) / m
    t = (hbar - 2501.0 * w) / (1.006 + 1.86 * w)
    assert w <= ws(t, p) + 1e-10
    return m, t, w


def reheat(m, t, w, target):
    return m * (h(target, w) - h(t, w))


print("== saturation checks ==")
for t in (24, 18, 17, 15, 13, 12, 9, 7):
    print(f"T={t:>2}  ps={ps(t):.5f} kPa  ws={ws(t)*1000:.4f} g/kg")

print("\n== inlet precool 30 -> 24, both feeds ==")
feeds = {}
for name, w0 in (("wet", 0.018), ("dry", 0.011)):
    t2, w2, water, heat, liq = cool(1.0, 30.0, w0, 24.0)
    feeds[name] = (t2, w2)
    print(f"{name}: w_in={w0*1000:.1f} g/kg  w24={w2*1000:.6f} g/kg  "
          f"drain={water*1000:.6f} g (true zero: {water == 0.0})  "
          f"Q={heat:.6f} kJ  dew24={dew((t2,w2,P)):.6f} C")

print("\n== 18 C witness plates from the real 24 C precooled originals ==")
for name, (t24, w24) in feeds.items():
    t18, w18, water, heat, liq = cool(1.0, t24, w24, 18.0)
    print(f"{name}: w18={w18*1000:.6f} g/kg  drain={water*1000:.6f} g "
          f"(true zero: {water == 0.0})  Q={heat:.6f} kJ  dew={dew((t18,w18,P)):.6f}")

print("\n== full route enumeration from wet precooled original ==")
m, t, w = 1.0, 24.0, feeds["wet"][1]
early_opts = [None, 18, 15, 12, 9]
late_opts = [None, 16, 13, 10, 7]
rows = []
infeasible = 0
for es, ls in itertools.product(early_opts, late_opts):
    m1, t1, w1 = m, t, w
    elec = 0.0
    drain = 0.0
    if es is not None:
        t1, w1, dwater, q, _ = cool(m1, t1, w1, es)
        elec += q / 2.8
        drain += dwater
    # makeup 0.45 kg dry, 23 C, 14 g/kg
    m2, t2, w2 = mix(m1, t1, w1, 0.45, 23.0, 0.014)
    if ls is not None:
        if ls > t2:
            infeasible += 1
            continue
        t3, w3, dwater, q, _ = cool(m2, t2, w2, ls)
        elec += q / 1.9
        drain += dwater
    else:
        t3, w3 = t2, w2
    qh = reheat(m2, t3, w3, 24.0)
    elec += qh / 0.97
    dp = dew((24.0, w3, P))
    rows.append(((es, ls), elec, dp, drain, m2, w3, t2))

print(f"feasible routes: {len(rows)}, infeasible late settings: {infeasible}")


def dominated(r, pool):
    (_, e, d, *_), = [r]
    for other in pool:
        if other is r:
            continue
        if other[1] <= e and other[2] <= d and (other[1] < e or other[2] < d):
            return True
    return False


for cap_e, cap_d in ((32.0, 17.0), (26.0, 13.0)):
    ok = [r for r in rows if r[1] <= cap_e + 1e-12 and r[2] <= cap_d + 1e-12]
    front = [r for r in ok if not dominated(r, ok)]
    front.sort(key=lambda r: (r[1], r[2]))
    print(f"\nlimits {cap_e} kJ / {cap_d} C: eligible={len(ok)} frontier={len(front)}")
    for settings, e, d, drain, m2, w3, tmix in front:
        print(f"  early={settings[0]} late={settings[1]}  E={e:.9f} kJ  "
              f"dew={d:.9f} C  drain={drain*1000:.6f} g  mixT={tmix:.9f}")

print("\n== best electricity and best dew regardless of caps (global view) ==")
print("min E:", min(rows, key=lambda r: r[1])[:3])
print("min dew:", min(rows, key=lambda r: r[2])[:3])

print("\n== final inspection: sealed 12 C-early / late-bypass route, 0.20 kg samples ==")
# reproduce sealed outlet state
m1, t1, w1 = 1.0, 24.0, feeds["wet"][1]
t1, w1, _, _, _ = cool(m1, t1, w1, 12)
m2, t2, w2 = mix(m1, t1, w1, 0.45, 23.0, 0.014)
# late bypass, reheat to 24 leaves vapor unchanged
w_sealed = w2
print(f"sealed vapor={w_sealed*1000:.6f} g/kg  dew@101.325={dew((24,w_sealed,101.325)):.6f}")
for p in (101.325, 115.0):
    for target in (19.0, 15.0):
        tt, ww, water, q, _ = cool(0.20, 24.0, w_sealed, target, p)
        print(f"P={p:>7} kPa plate {target:>4} C: ws={ws(target,p)*1000:.6f} g/kg  "
              f"condensate={water*1000:.6f} g  accept(<=0.15g)={water*1000 <= 0.15 + 1e-12}")

print("\n== global water balance for the sealed route ==")
_, _, d1, _, _ = cool(1.0, 24.0, feeds["wet"][1], 12)
total_water_in = 0.018 + 0.45 * 0.014
vapor_out = m2 * w_sealed
print(f"water in={total_water_in*1000:.6f} g, early drain={d1*1000:.6f} g, "
      f"vapor out={vapor_out*1000:.6f} g, residual={(total_water_in - d1 - vapor_out):.3e}")
