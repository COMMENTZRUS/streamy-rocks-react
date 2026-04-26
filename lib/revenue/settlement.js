export function calculateSplit(grossMicros) {
  const gross = Number(grossMicros || 0);
  const creatorShareMicros = Math.floor(gross * 0.2);
  return {
    grossMicros: gross,
    creatorShareMicros,
    platformShareMicros: gross - creatorShareMicros,
  };
}
