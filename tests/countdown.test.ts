import { expect, test } from "vitest";
import { parseCountdown, formatCountdown } from "../src/model/countdown";

test.each(["70", "70:00", "1:10:00", " 70 "])("%s represents 1 hour 10 minutes", input => {
 expect(parseCountdown(input)).toBe(4_200_000);
 expect(formatCountdown(parseCountdown(input)!)).toBe("1:10:00");
});

test.each([
 ["1", 60_000], ["00:01", 1_000], ["90:30", 5_430_000],
 ["120", 7_200_000], ["125:15", 7_515_000], ["2:05:15", 7_515_000],
 ["45:00", 2_700_000], ["0:59:59", 3_599_000],
])("accepts %s", (input, ms) => {
 expect(parseCountdown(input)).toBe(ms);
});

test.each(["", "0", "0:00", "0:00:00", "-70", "1.5", "70:60", "1:70:00", "1:2:60", "70:", "1:2:3:04", "70 minutes", "Infinity", "9007199254740991", "999999999999999999999999:00"])("rejects invalid duration %s", input => {
 expect(parseCountdown(input)).toBeNull();
});
