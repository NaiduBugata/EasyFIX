// The bar chart of the dashboards. The chart library is large, so it is fetched only where a chart is shown.
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/** `bars` are [field, label, colour]; `tick` colours the axis texts and `format` writes the values of the axis. */
export default function Bars({ data, bars, chart, size, tick, format, tooltip }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} {...chart}>
        <CartesianGrid vertical={false} stroke="rgba(105,65,165,0.12)" />
        <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fontSize: 12, ...tick }} minTickGap={14} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12, ...tick }} tickFormatter={format} />
        <Tooltip {...tooltip} />
        {bars.map(([key, name, color]) => <Bar key={key} dataKey={key} name={name} fill={color} radius={[4, 4, 0, 0]} maxBarSize={size} />)}
      </BarChart>
    </ResponsiveContainer>
  );
}
