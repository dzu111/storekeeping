// src/lib/mytDate.ts

/** Returns the current calendar year in Malaysia (Asia/Kuala_Lumpur, UTC+8) */
export function getCurrentMytYear(): number {
  const mytDateStr = new Date().toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kuala_Lumpur',
  }); // "YYYY-MM-DD"
  return Number(mytDateStr.slice(0, 4));
}

/** Returns exact UTC ISO boundaries for a full Malaysian calendar year */
export function getMytYearBounds(year: number) {
  return {
    startIso: `${year}-01-01T00:00:00+08:00`,
    endIso: `${year}-12-31T23:59:59.999+08:00`,
  };
}