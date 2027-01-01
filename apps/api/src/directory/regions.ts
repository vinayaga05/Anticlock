const aliases: Record<string, string> = {
  pondy: "Puducherry",
  pondicherry: "Puducherry",
  pondichery: "Puducherry",
  mahé: "Mahe",
};

export function directoryDistrict(name: string) {
  const base = name.trim().replace(/\s+district$/i, "");
  const key = base.toLowerCase();
  return Object.hasOwn(aliases, key) ? aliases[key]! : base;
}

export function isPuducherryRegion(name: string | null) {
  return (
    !!name &&
    /^(puducherry|karaikal|mahe|yanam)$/i.test(directoryDistrict(name))
  );
}

// Retain literal place names in searches while matching their canonical district.
export function directorySearch(text: string) {
  return text
    .normalize("NFKC")
    .match(/[\p{L}\p{M}\p{N}]+/gu)
    ?.map((token) => {
      const district = directoryDistrict(token);
      return district === token ? token + ":*" : `(${token}:* | ${district}:*)`;
    })
    .join(" & ");
}
