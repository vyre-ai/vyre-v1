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
  url: `https://github.com/openai/codex/releases/download/rust-v0.166.0/codex-${triple}.zst`,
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
): EngineBuild => ({ url: `https://x.ai/cli/grok-1.0.70-${platform}.zst`, size, sha256, binarySize, binarySha256 });

const CODEX_LINUX_X64 = codex(
  "x86_64-unknown-linux-musl",
  86978850,
  "5a2832a53f9366c5f57a1fee7639822d2a7b4527bc26cfb2ea67b00ef2bca87d",
  319346888,
  "b8a11fedf24b2dfb59a70c9e52b030f9a508dcd49cd2dd0d41956f4c785156b8",
);
const CODEX_LINUX_ARM64 = codex(
  "aarch64-unknown-linux-musl",
  81961890,
  "cae38c9a99d13ed0515d294e1eb094592118b43461cb907402bdf9fda94aa76a",
  277549176,
  "f2e6c980c937e734644bed1b4a9a018d3e63a0ccbe71aafc85c86a8c6e4b462a",
);
const GROK_LINUX_X64 = grok(
  "linux-x86_64",
  57553935,
  "e751b614949d8458702367b0e0f333904c58258ad3e431a7226b14a42b74f847",
  195700192,
  "22d281c5964c5444147328096ba2a221f3f0874c6858e27c825656a80f6e58e9",
);
const GROK_LINUX_ARM64 = grok(
  "linux-aarch64",
  54274393,
  "1c528d71c8abcc67d3b1eaa3715e0be512a582e79b2043dea75a0c951deec61c",
  166639048,
  "3aa36883574b263088e5addffe241f55430e8daaee1a0c4934b02180007a9761",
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
    version: "0.166.0",
    hosts: ["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"],
    builds: {
      "darwin-arm64": codex(
        "aarch64-apple-darwin",
        76852735,
        "ca1c559c977c6e14ccd67766af898f6837c0d19339ebd579167ca30fa3a8cd01",
        268972064,
        "39acf979729dd290f9a24ee38b2914e036c91b65952872e28ae2a6b88a7db7c1",
      ),
      "darwin-x64": codex(
        "x86_64-apple-darwin",
        84411155,
        "54de013d725a174ae86d8a3692c46ffa8ae6f9158fc4d5c1155307f17206e116",
        289445104,
        "1361e18268866b7f9f5e8703fabcea0a2a990a439eedcce03940abb4ba9eaaeb",
      ),
      "linux-x64": CODEX_LINUX_X64,
      "linux-x64-musl": CODEX_LINUX_X64,
      "linux-arm64": CODEX_LINUX_ARM64,
      "linux-arm64-musl": CODEX_LINUX_ARM64,
      // the digests GitHub shows for codex-<triple>.exe.zst and codex-<triple>.exe; the downloads were checked against both
      "win32-x64": codex(
        "x86_64-pc-windows-msvc.exe",
        91527326,
        "5aa3c88e75bd0c843c48e2fe7062999546f0d3094a3361659c2d731dfdf84960",
        371735856,
        "9d563ee4e0441ff9d59d612013e0460ddf8e5709735c2d9f6b98b7ef8ca4eb42",
      ),
      "win32-arm64": codex(
        "aarch64-pc-windows-msvc.exe",
        84641843,
        "c87aa6cd5e52b782fe656321847dce0633d1fb7dc51f5f1fbe58f32975d31b1b",
        313027888,
        "d92bb6a3259980a742049882f396eb09eb26734589accc7f2c5173b7ab926138",
      ),
    },
  },
  grok: {
    program: "grok",
    version: "1.0.70",
    hosts: ["x.ai"],
    builds: {
      "darwin-arm64": grok(
        "macos-aarch64",
        53423354,
        "f6fbbc48d04fb7e99210cb597f44a5fb8150e770f363fcf70e3f537312e3dfcf",
        179063008,
        "5c8a688251bf61e35370b828b6a353b0a20fcc3f64000de8a91d426039f29cec",
      ),
      "darwin-x64": grok(
        "macos-x86_64",
        57935399,
        "9b47b294f70df257e73536dcf1a52bfa034861961d47dec153980771f4f55506",
        193578304,
        "d9ecd462f1f3c3b40a7a131944987ee7ed1c38069b7009cc4107398ab767f484",
      ),
      "linux-x64": GROK_LINUX_X64,
      "linux-x64-musl": GROK_LINUX_X64,
      "linux-arm64": GROK_LINUX_ARM64,
      "linux-arm64-musl": GROK_LINUX_ARM64,
      // taken from the files (xAI publishes no sums); the .exe.zst unpacks to the same bytes as the plain .exe its own installer fetches
      "win32-x64": grok(
        "windows-x86_64.exe",
        52172755,
        "cc69e42ea18aeb73ca90015139ddc01e1969d34e02a0cdda75803eb78c84587a",
        176011920,
        "1e03c16cf2bd4626a79d6b1ea1430f88c38e0c8ec75edd283a60de11296ba326",
      ),
      "win32-arm64": grok(
        "windows-aarch64.exe",
        49847430,
        "3d69574f1499813a38c88b476e4941767821ce99e0161e2da0f8de61693d1af7",
        149485200,
        "0e3584b6ab8df12e480c1b9ef37f26330b68c080b50bdb7b2f386de8133bc6c0",
      ),
    },
  },
});

/** The pin of a program Vyre can install, or undefined. */
export const pinOf = (program: string): EnginePin | undefined =>
  Object.hasOwn(ENGINE_PINS, program) ? ENGINE_PINS[program as EnginePin["program"]] : undefined;
