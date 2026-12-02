export function calculateAttendancePercentage(studentsPresent, studentsTotal) {
  if (
    studentsPresent === null ||
    studentsPresent === undefined ||
    studentsTotal === null ||
    studentsTotal === undefined
  ) {
    return null;
  }

  const present = Number(studentsPresent);
  const total = Number(studentsTotal);
  if (!Number.isInteger(present) || !Number.isInteger(total) || total <= 0 || present < 0 || present > total) {
    return null;
  }

  return Number(((present / total) * 100).toFixed(2));
}
