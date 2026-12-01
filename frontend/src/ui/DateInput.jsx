import { useState } from "react";
import { formatDate } from "../shared/format";

// Earliest date any date field accepts (stops typos like year 0202 or 1026).
export const EARLIEST_DATE = "1900-01-01";

// A date box that refuses dates outside min..max, whether picked from the calendar or typed.
// `max` greys out later days in the calendar, but browsers still let a later date be typed,
// so a date after `max` is cleared at once with a message. A date before `min` is checked
// when leaving the box (while the year is being typed it passes through 0002, 0020 ...).
export default function DateInput({ id, value, onChange, min = EARLIEST_DATE, max, className, tooLate, disabled }) {
  const [problem, setProblem] = useState("");
  const late = tooLate || (max ? `Date cannot be after ${formatDate(max)}.` : "");
  const early = `Date cannot be before ${formatDate(min)}.`;

  return (
    <>
      <input
        id={id}
        type="date"
        min={min}
        max={max}
        disabled={disabled}
        className={className}
        value={value ?? ""}
        onChange={(e) => {
          const v = e.target.value;
          if (v && max && v > max) {
            setProblem(late);
            onChange("");
            return;
          }
          setProblem("");
          onChange(v);
        }}
        onBlur={(e) => {
          const v = e.target.value;
          if (v && min && v < min) {
            setProblem(early);
            onChange("");
          }
        }}
      />
      {problem && <p className="mt-1 text-xs text-red-600">{problem}</p>}
    </>
  );
}
