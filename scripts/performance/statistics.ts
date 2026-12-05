export function distribution(samples: readonly number[]) {
  if (!samples.length) return null
  const sorted = [...samples].sort((a, b) => a - b)
  const count = sorted.length
  const mean = sorted.reduce((sum, value) => sum + value, 0) / count
  const percentile = (probability: number) => sorted[Math.max(0, Math.ceil(count * probability) - 1)]
  const sd = Math.sqrt(sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, count - 1))
  return { count, mean, sd, min: sorted[0], p50: percentile(0.5), p95: percentile(0.95),
    p99: percentile(0.99), p999: percentile(0.999), max: sorted[count - 1] }
}
