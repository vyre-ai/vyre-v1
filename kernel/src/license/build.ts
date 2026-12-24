// What kind of build this is. In the repository it is always the development build with no Vyre key and no service address, so a
// checkout can run only in development mode. The release job rewrites this one file (scripts/release/license-stamp.ts) from its
// two build inputs, VYRE_LICENSE_PUBKEY and VYRE_LICENSE_URL: kind "release", Vyre's real public key and the license service
// address. Neither is ever committed. A file with any field not at its development value counts as a release, so a half-stamped
// build cannot be run without a license.
export const BUILD: { readonly kind: "development" | "release"; readonly vyreKey: string; readonly licenseUrl: string } = {
  kind: "development",
  vyreKey: "",
  licenseUrl: "",
};
