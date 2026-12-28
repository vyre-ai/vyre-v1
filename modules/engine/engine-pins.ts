// The one place the CLI engines' versions are pinned: the version of Claude Code, Codex and Grok that Vyre installs into its own engines folder (engine-install.ts) and bakes into the server image
// (images/vyred/Dockerfile runs bake-engines.ts). Each build names the vendor's own download, its size and SHA-256, and the size and SHA-256 of the program inside it, so a download is checked against
// what is written here before anything is made executable, never against what the server says about itself. Bump a version on purpose: fetch the vendor's files, check them against the vendor's own list
// (Claude Code's manifest.json and manifest.zst.json, the digests GitHub shows on a Codex release; Grok publishes none, so its sums were taken from the files and matched against a copy xAI's own installer
// put on a Mac), and write all four numbers.

/**
 * The computers Vyre installs engines on. A Linux built against musl (Alpine) is its own entry: Claude Code ships a separate build for it; Codex and Grok are static, so the same file serves both.
 * Windows builds are programs ending in .exe (engine-install.ts programFile).
 */
export type EnginePlatform =
  | "darwin-arm64"
  | "darwin-x64"
  | "linux-x64"
  | "linux-arm64"
  | "linux-x64-musl"
  | "linux-arm64-musl"
  | "win32-x64"
  | "win32-arm64";

export interface EngineBuild {
  /** The vendor's file: the program, compressed with zstd. */
  url: string;
  size: number;
  sha256: string;
  /** The program once unpacked. */
  binarySize: number;
  binarySha256: string;
}

export interface EnginePin {
  program: "claude" | "codex" | "grok";
  version: string;
  /** The only hosts a download may touch, the redirects it follows included. */
  hosts: readonly string[];
  builds: Readonly<Partial<Record<EnginePlatform, EngineBuild>>>;
}

const claude = (
  platform: string,
  size: number,
  sha256: string,
  binarySize: number,
  binarySha256: string,
  file = "claude.zst",
): EngineBuild => ({
  url: `https://downloads.claude.ai/claude-code-releases/2.1.358/${platform}/${file}`,
  size,
  sha256,
  binarySize,
  binarySha256,
});
const codex = (
  triple: string,
  size: number,
  sha256: string,
  binarySize: number,
  binarySha256: string,
): EngineBuild => ({
  url: `https://github.com/openai/codex/releases/download/rust-v0.180.0/codex-${triple}.zst`,
  size,
  sha256,
  binarySize,
  binarySha256,
});
const grok = (
  platform: string,
  size: number,
  sha256: string,
  binarySize: number,
  binarySha256: string,
): EngineBuild => ({ url: `https://x.ai/cli/grok-1.0.116-${platform}.zst`, size, sha256, binarySize, binarySha256 });

const CODEX_LINUX_X64 = codex(
  "x86_64-unknown-linux-musl",
        94462980,
        "f23628aea0d7a2f5c42e74dcd844cb3694fc950871a4eefcae456fb91889892d",
        317412152,
        "046cfe6da4cb02263537141873d63f8a7b457062aabc4a47d99a08c37ccec51b",
);
const CODEX_LINUX_ARM64 = codex(
  "aarch64-unknown-linux-musl",
        93759288,
        "86a0ec0e3dbf19e3e8c202006d9d373f901bea4b4448725e0bdbb0f617fb9f76",
        312354336,
        "d18547f82cd1c96d6610efd397cf313a64da3803bc2ee037fe20002ff65d624e",
);
const GROK_LINUX_X64 = grok(
  "linux-x86_64",
        64117363,
        "44d281d1f64afc1f877db908403bcf51edeac501f828d6f293d572dc33581233",
        217900104,
        "96b7d436d7405eb8b4da5ad5fd9f97c900b8d63175682aa41db119a5ec1c29c0",
);
const GROK_LINUX_ARM64 = grok(
  "linux-aarch64",
        60552444,
        "b15edc3cea94037cfb0804fa295c76c3b044690d7e78daca3b7f6bb4e512caeb",
        186134128,
        "a6ca2d0d93579b4f035037e791e0c2079929a4c905ce61a6fe037ce82636f07c",
);

export const ENGINE_PINS: Readonly<Record<EnginePin["program"], EnginePin>> = Object.freeze({
  claude: {
    program: "claude",
    version: "2.1.358",
    hosts: ["downloads.claude.ai"],
    builds: {
      "darwin-arm64": claude(
        "darwin-arm64",
        120507149,
        "10d701d71c8f1905ae74e59ce61f726a2a2e728f4759c0d3d8e700e15ea6d817",
        339743312,
        "82c0947e258f28cc8531d6d37fb367f06f2731c9bc06368a54038250c34b8d89",
      ),
      "darwin-x64": claude(
        "darwin-x64",
        125083756,
        "44833f3324092a27d7f2b4fe5a3f1103b10dbeaf51fb44650162fefec99537a3",
        318247952,
        "eecc86ad5372e942031159798bd6a37d2652a57fc750fabde95469ee72310870",
      ),
      "linux-x64": claude(
        "linux-x64",
        130767065,
        "b6c7bb2d1f4e027908d26d995486368c4e28b394a9f2534d3dadfbc1660b3612",
        326460080,
        "b4867406bbf4053e627d466a46dde08b509962e4f0cd240deefc08ed440617d5",
      ),
      "linux-arm64": claude(
        "linux-arm64",
        129634243,
        "06b31a022bdd171be6f45e47456ef284a6f0219c697a7ca806373a8c97e5d3fa",
        350676552,
        "8e28298e689f84b8fbe66f09ecf9acade601a50383a2bf4631bb33dd1c21c401",
      ),
      "linux-x64-musl": claude(
        "linux-x64-musl",
        126642573,
        "1e544a7523a089a4c2ea45232aca11965814db8e6cea3bbb1fa671529369f36b",
        317101264,
        "ef4c574a90b1cfe128cd39f4a607567fad10312e130db64057e9a60ed3c4c3ac",
      ),
      "linux-arm64-musl": claude(
        "linux-arm64-musl",
        125677237,
        "94cea2891e78c6f848d6e079d1f3c2a1c32175f7328984e0ec27c46c76a8908f",
        341996568,
        "a2230d0f55f27861ab333ed08f6ca78b995e67e7834e4de0f19c07c3f909ae96",
      ),
      // manifest.zst.json (claude.exe.zst) and manifest.json (claude.exe) of 2.1.358; the downloads were checked against both
      "win32-x64": claude(
        "win32-x64",
        133278016,
        "30b9c0b19dc4a4854024b87e50fe206ac40378034c7a3ad314ca9ecabd76183b",
        328540832,
        "3aa9da6362ba934b2fd096415918aab8281aa8c9d0fd03341477de9fbfaf5454",
        "claude.exe.zst",
      ),
      "win32-arm64": claude(
        "win32-arm64",
        129393262,
        "a4da0f7302725d581a6d6d13dc1e0aa48f92ef8985ac82919cd4a8461f04a1ab",
        348887200,
        "bc9602da2682680a21fdd6452c4abf99551d1cb2b119401a739c87b6fb370c1e",
        "claude.exe.zst",
      ),
    },
  },
  codex: {
    program: "codex",
    version: "0.180.0",
    hosts: ["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"],
    builds: {
      "darwin-arm64": codex(
        "aarch64-apple-darwin",
        87368222,
        "502c4b0d250e12265e8dd2b20992d7197d8466dbf491964c6e9234165ad07a4e",
        302923248,
        "80203a1d83c9e8ec14ae4089f33adc3cd0d9df1007498cb129f14b2fe811316c",
      ),
      "darwin-x64": codex(
        "x86_64-apple-darwin",
        96358033,
        "fe1e6f32fc3860b728a30bfa98c46df3aab43b42c72f1ce644a540d472eb94c8",
        323827360,
        "7ce6b3eb5897d4606b5640a6ebafd35ff8dc991108843feff05ce29abb081eaa",
      ),
      "linux-x64": CODEX_LINUX_X64,
      "linux-x64-musl": CODEX_LINUX_X64,
      "linux-arm64": CODEX_LINUX_ARM64,
      "linux-arm64-musl": CODEX_LINUX_ARM64,
      // the digests GitHub shows for codex-<triple>.exe.zst and codex-<triple>.exe; the downloads were checked against both
      "win32-x64": codex(
        "x86_64-pc-windows-msvc.exe",
        104236142,
        "e2f5662231e4b0f829ca5beedcba3b5c015e78a26937fd903feab3cd590b7096",
        412357936,
        "1ced3037c27ab68bd7e53e7ef5801293fea743ec7474b6318d2788c8d0bbf9a2",
      ),
      "win32-arm64": codex(
        "aarch64-pc-windows-msvc.exe",
        96740586,
        "619006c0dcd12d54ea551e72a42d51f750f40a287142cd7395f4eca6c598ad6f",
        348007728,
        "f2e2da1d579b6e5793345761d3344b82fabd907974ce3bc8e5764f2c80ea6e8b",
      ),
    },
  },
  grok: {
    program: "grok",
    version: "1.0.116",
    hosts: ["x.ai"],
    builds: {
      "darwin-arm64": grok(
        "macos-aarch64",
        58767683,
        "502070569458b6b45a6e5ae79865e342686cf93e0af0eaef749167a8d515f7e4",
        198066672,
        "f9a61bb280d4f9995055986ff31d7f802fd4877d65fd4082e12a98c87d6e080f",
      ),
      "darwin-x64": grok(
        "macos-x86_64",
        63489362,
        "ab60c8e5c52d940a98555ff9b542abafad18e90568a8eb4c466d137fafa8fb1f",
        210096560,
        "c45c677101be90cc6880560342a3bd8de07d7b4672ca94e06f07e08665d8c946",
      ),
      "linux-x64": GROK_LINUX_X64,
      "linux-x64-musl": GROK_LINUX_X64,
      "linux-arm64": GROK_LINUX_ARM64,
      "linux-arm64-musl": GROK_LINUX_ARM64,
      // taken from the files (xAI publishes no sums); the .exe.zst unpacks to the same bytes as the plain .exe its own installer fetches
      "win32-x64": grok(
        "windows-x86_64.exe",
        58530577,
        "fa269dece5e3182f3757865b5b6cff0986763d5ba0e0519040b5492a471b01ea",
        196649616,
        "e99f48bc783ee5e0e1f07bb8be2b2501b95f51a877d8b62f21669f4a05940310",
      ),
      "win32-arm64": grok(
        "windows-aarch64.exe",
        56042603,
        "70cbf177e73d0af763849141bb221bb8fb1d0de61c0f08c8e7db7900b8dec13e",
        167531152,
        "d58655e4ba7464e0ac7aaf5591c74fafefeb26be9c23dd0530cd2f190c34e086",
      ),
    },
  },
});

/** The pin of a program Vyre can install, or undefined. */
export const pinOf = (program: string): EnginePin | undefined =>
  Object.hasOwn(ENGINE_PINS, program) ? ENGINE_PINS[program as EnginePin["program"]] : undefined;
