// Khu vực & địa điểm: ported from legacy ube + sbe (US state map, d3-geo Albers USA like the old app).
import { useMemo } from "react";
import { geoAlbersUsa, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import statesTopo from "us-atlas/states-10m.json";
import type { FeatureCollection, Geometry } from "geojson";
import { Panel } from "../components/ui";
import { isEn } from "../lib/i18n";
import { money, money2, num1, pct } from "../lib/format";
import { topBy, type SalesRow } from "../lib/sales";

const STATES: Record<string, string> = {
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE", Florida: "FL", Georgia: "GA",
  Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD",
  Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ",
  "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC",
  "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY", "District of Columbia": "DC",
};
const NAME_OF = Object.fromEntries(Object.entries(STATES).map(([n, c]) => [c, n]));
const LOOKUP = new Map(Object.entries(STATES).flatMap(([n, c]) => [[n.toLowerCase(), c], [c.toLowerCase(), c]]));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const GEO = feature(statesTopo as any, (statesTopo as any).objects.states) as unknown as FeatureCollection<Geometry, { name: string }>;
const PROJ = geoAlbersUsa().fitSize([1028, 620], GEO);
const PATH = geoPath(PROJ);

function UsaMap({ rows }: { rows: SalesRow[] }) {
  const byState = useMemo(() => {
    const m = new Map<string, { revenue: number; customers: Set<string> }>();
    for (const r of rows) {
      const c = LOOKUP.get(r.state.trim().toLowerCase());
      if (!c) continue;
      const g = m.get(c) || { revenue: 0, customers: new Set<string>() };
      g.revenue += r.revenue;
      if (r.customer) g.customers.add(r.customer);
      m.set(c, g);
    }
    return m;
  }, [rows]);
  const max = Math.max(...[...byState.values()].map((x) => x.revenue), 1);
  const fill = (v: number) => (!v ? "#e8eef4" : v / max > 0.75 ? "#163e6c" : v / max > 0.45 ? "#2f6da1" : v / max > 0.2 ? "#6d9bc3" : "#b8d0e5");
  const list = [...byState.entries()].sort((a, b) => b[1].revenue - a[1].revenue);
  return (
    <div className="usa-map-wrap">
      <div className="usa-map-key"><span>Doanh thu thấp</span><i /><i /><i /><i /><span>Cao</span></div>
      <div className="usa-map-canvas" tabIndex={0} aria-label="Có thể cuộn ngang bản đồ trên màn hình nhỏ">
        <svg className="usa-map" viewBox="0 0 1028 620" role="img" aria-label="Bản đồ khách hàng và doanh thu theo bang của Mỹ">
          <g>
            {GEO.features.map((f) => {
              const name = f.properties?.name || "", code = STATES[name] || name, s = byState.get(code);
              const rev = s?.revenue || 0, cus = s?.customers.size || 0;
              return (
                <path key={code} data-state={code} d={PATH(f) || ""} fill={fill(rev)} tabIndex={0} aria-label={`${name}: ${cus} ${isEn() ? "customers" : "khách hàng"}, ${money.format(rev)}`}>
                  <title>{`${name} · ${cus} khách hàng · ${money2.format(rev)}`}</title>
                </path>
              );
            })}
          </g>
          <g className="usa-map-labels">
            {GEO.features.map((f) => {
              const name = f.properties?.name || "", code = STATES[name] || name, s = byState.get(code);
              if (!s) return null;
              const [cx, cy] = PATH.centroid(f), b = PATH.bounds(f), tiny = b[1][0] - b[0][0] < 34;
              if (!Number.isFinite(cx)) return null;
              const label = s.revenue >= 1e6 ? `$${(s.revenue / 1e6).toFixed(1)}M` : `$${Math.round(s.revenue / 1e3)}K`;
              return (
                <text key={code} x={cx} y={cy - (tiny ? 0 : 8)} className={`${tiny ? "tiny" : ""}${s.revenue / max > 0.45 ? " on-dark" : ""}`}>
                  <tspan x={cx} dy="0" className="state-code">{code}</tspan>
                  {!tiny && (<><tspan x={cx} dy="13">{s.customers.size} {isEn() ? "CUS" : "KH"}</tspan><tspan x={cx} dy="12">{label}</tspan></>)}
                </text>
              );
            })}
          </g>
        </svg>
      </div>
      <p className="usa-map-note">Rê chuột hoặc dùng bàn phím để xem chi tiết. Trên điện thoại, vuốt ngang để giữ nhãn dễ đọc.</p>
      <div className="usa-state-summary" aria-label="Danh sách số liệu theo bang">
        {list.map(([code, s]) => (
          <article key={code}>
            <b>{code}</b>
            <span>{NAME_OF[code] || code}<small>{s.customers.size} khách hàng</small></span>
            <strong>{money.format(s.revenue)}</strong>
          </article>
        ))}
      </div>
    </div>
  );
}

export default function Geography({ rows }: { rows: SalesRow[] }) {
  const ranked = useMemo(() => topBy(rows, "state", 50), [rows]);
  const customers = useMemo(() => new Set(rows.filter((r) => r.customer).map((r) => r.customer)).size, [rows]);
  return (
    <>
      <div className="section-lead">
        <div>
          <span>ĐỘ PHỦ THỊ TRƯỜNG</span>
          <h2>Hiệu quả theo khu vực</h2>
          <p>So sánh độ phủ doanh thu và áp lực tồn đơn, đồng thời vẫn giữ lại dữ liệu thiếu thông tin địa lý.</p>
        </div>
      </div>
      <div className="grid-2">
        <Panel title="Khách hàng và doanh thu theo bang" sub={`${num1.format(customers)} khách hàng trong phạm vi đang lọc · màu đậm theo doanh thu`} className="usa-map-panel">
          <UsaMap rows={rows} />
        </Panel>
      </div>
      <Panel title="Bảng chi tiết" sub={`${ranked.length} đối tượng đã xếp hạng`}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Hạng</th><th>Đối tượng</th><th className="num">Doanh thu</th><th className="num">Đơn hàng</th><th className="num">Khách hàng</th><th className="num">Tồn đơn</th><th className="num">Hoàn thành</th></tr></thead>
            <tbody>
              {ranked.map((r, i) => (
                <tr key={r.name}><td>{i + 1}</td><td><strong>{r.name}</strong></td><td className="num">{money2.format(r.revenue)}</td><td className="num">{num1.format(r.orders)}</td><td className="num">{num1.format(r.customers)}</td><td className="num amber-text">{money2.format(r.backlog)}</td><td className="num">{pct.format(r.ordered ? r.revenue / r.ordered : 0)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}
