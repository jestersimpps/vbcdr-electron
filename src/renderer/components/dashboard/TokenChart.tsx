import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { getChartPalette } from '@/config/chart-palette'
import { formatTokens } from '@/lib/token-display'

interface TokenChartProps {
  tokenChart: {
    rows: Array<Record<string, string | number>>
    series: Array<{ projectId: string; projectName: string }>
  }
  palette: ReturnType<typeof getChartPalette>
  colorForProject: Record<string, string>
}

export default function TokenChart({ tokenChart, palette, colorForProject }: TokenChartProps): React.ReactElement {
  return (
    <ResponsiveContainer width="100%" height={160}>
      <BarChart data={tokenChart.rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
        <XAxis dataKey="label" stroke={palette.axis} tick={{ fontSize: 10 }} />
        <YAxis
          stroke={palette.axis}
          tick={{ fontSize: 10 }}
          width={44}
          tickFormatter={(v) => formatTokens(v as number)}
        />
        <Tooltip
          wrapperStyle={{ zIndex: 1000, pointerEvents: 'none' }}
          cursor={{ fill: palette.cursorFill }}
          contentStyle={{
            background: palette.tooltipBg,
            border: `1px solid ${palette.tooltipBorder}`,
            fontSize: 11
          }}
          formatter={(v) => formatTokens(v as number)}
        />
        {tokenChart.series.map((p) => (
          <Bar
            key={p.projectId}
            dataKey={p.projectName}
            stackId="tokens"
            fill={colorForProject[p.projectId]}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  )
}
