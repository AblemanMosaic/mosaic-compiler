// Read or select the PE32+ stack reserve without changing program code bytes.
export function peStack(bytes) {
  const image = Buffer.from(bytes);
  if (image.length < 0x40 || image.toString("ascii", 0, 2) !== "MZ")
    throw new Error("not a PE image");
  const pe = image.readUInt32LE(0x3c);
  if (pe + 24 > image.length || image.toString("ascii", pe, pe + 4) !== "PE\0\0")
    throw new Error("invalid PE header");
  const optionalSize = image.readUInt16LE(pe + 20);
  const optional = pe + 24;
  if (optionalSize < 88 || optional + optionalSize > image.length || image.readUInt16LE(optional) !== 0x20b)
    throw new Error("expected a complete PE32+ optional header");
  return {offset: optional + 72, reserve: image.readBigUInt64LE(optional + 72),
    commit: image.readBigUInt64LE(optional + 80)};
}

export function withPeStackReserve(bytes, mib) {
  if (!Number.isInteger(mib) || mib < 1 || mib > 1048576)
    throw new Error("--pe-stack-mib must be an integer from 1 to 1048576");
  const image = Buffer.from(bytes);
  const {offset, commit} = peStack(image);
  const reserve = BigInt(mib) * 1048576n;
  if (reserve < commit) throw new Error("PE stack reserve is smaller than stack commit");
  image.writeBigUInt64LE(reserve, offset);
  return image;
}
