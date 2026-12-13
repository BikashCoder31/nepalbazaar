export function fictionalFonepayQr(terminalId: string, amount: string, reference: string) {
  const tlv = (tag: string, value: string) => tag + String(value.length).padStart(2, '0') + value;
  const merchant = tlv('00', 'fonepay.com') + tlv('07', terminalId);
  const payload = '000201010212' + tlv('26', merchant) + '5303524' + tlv('54', amount) + '5802NP' +
    tlv('62', tlv('05', reference)) + '6304';
  let checksum = 0xffff;
  for (const byte of Buffer.from(payload)) {
    for (let bit = 7; bit >= 0; bit--) {
      const different = Boolean(checksum & 0x8000) !== Boolean(byte & (1 << bit));
      checksum = (checksum << 1) & 0xffff;
      if (different) checksum ^= 0x1021;
    }
  }
  return payload + checksum.toString(16).padStart(4, '0');
}
