/**
 * Society Payments timestamps are SQLite CURRENT_TIMESTAMP values: UTC, with
 * the canonical `YYYY-MM-DD HH:MM:SS` representation (no offset or fraction).
 * Historical text outside that exact representation is not safe to compare.
 */
const CANONICAL_SQLITE_UTC_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;

export const isCanonicalSqliteUtcTimestamp = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const match = CANONICAL_SQLITE_UTC_TIMESTAMP.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  if (year < 1 || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false;
  const leapYear = year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0);
  const daysInMonth = month === 2 ? (leapYear ? 29 : 28) : ([4, 6, 9, 11].includes(month) ? 30 : 31);
  return day >= 1 && day <= daysInMonth;
};

/**
 * SQL equivalent of isCanonicalSqliteUtcTimestamp. It deliberately checks
 * calendar arithmetic itself instead of trusting SQLite date parsing, which
 * can normalize impossible dates such as February 30 into March.
 * `expression` must be a static SQL expression supplied by source code.
 */
export const canonicalSqliteUtcTimestampSql = (expression: string): string => {
  const yearText = `substr(${expression}, 1, 4)`;
  const year = `CAST(${yearText} AS INTEGER)`;
  const month = `substr(${expression}, 6, 2)`;
  const dayText = `substr(${expression}, 9, 2)`;
  const day = `CAST(${dayText} AS INTEGER)`;
  const hour = `substr(${expression}, 12, 2)`;
  const minute = `substr(${expression}, 15, 2)`;
  const second = `substr(${expression}, 18, 2)`;
  const februaryDays = `(CASE WHEN (${year} % 400 = 0 OR (${year} % 4 = 0 AND ${year} % 100 <> 0)) THEN 29 ELSE 28 END)`;
  const maximumDay = `(CASE
    WHEN ${month} = '02' THEN ${februaryDays}
    WHEN ${month} IN ('04','06','09','11') THEN 30
    ELSE 31
  END)`;

  return `(
    ${expression} IS NOT NULL
    AND typeof(${expression}) = 'text'
    AND length(${expression}) = 19
    AND ${expression} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9]'
    AND ${yearText} <> '0000'
    AND ${month} BETWEEN '01' AND '12'
    AND ${dayText} BETWEEN '01' AND '31'
    AND ${day} <= ${maximumDay}
    AND ${hour} BETWEEN '00' AND '23'
    AND ${minute} BETWEEN '00' AND '59'
    AND ${second} BETWEEN '00' AND '59'
  )`;
};
