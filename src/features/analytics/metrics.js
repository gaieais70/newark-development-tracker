export function renterShare(row) {
  const total = row?.total_occupied;
  const renter = row?.renter_occupied;
  if (typeof total !== 'number' || !Number.isFinite(total) || total <= 0 ||
    typeof renter !== 'number' || !Number.isFinite(renter) || renter < 0 || renter > total) return null;
  return renter / total;
}
