const number = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 10 });

/** A price as our own text shows it: "₹12.20". Extra decimals stay, so a real difference is never hidden. */
export const showPrice = (value: string, currency: string): string => {
  const amount = number.format(Number(value));
  return currency === 'INR' ? `₹${amount}` : `${currency} ${amount}`.trim();
};
