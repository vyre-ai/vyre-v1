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

export interface EngineFile {
  /** The vendor's file: the program, compressed with zstd. */
  url: string;
  size: number;
  sha256: string;
  /** The program once unpacked. */
  binarySize: number;
  binarySha256: string;
}
export interface EngineBuild extends EngineFile {
  /** A second program the engine starts by itself and looks for in its own folder. The two are one install: a computer has both or neither. */
  helper?: EngineFile & { program: string };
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
/**
 * The newest models run every command, file and tool through codex-code-mode-host: without it beside codex each of them fails ("failed to spawn code-mode host", seen on 0.180.0). So a Codex build cannot be
 * written down here without its helper, from the same release.
 */
const CODEX_HELPER = "codex-code-mode-host";
const codex = (
  triple: string,
  size: number,
  sha256: string,
  binarySize: number,
  binarySha256: string,
  helper: readonly [size: number, sha256: string, binarySize: number, binarySha256: string],
): EngineBuild => {
  const file = (name: string): string =>
    `https://github.com/openai/codex/releases/download/rust-v0.180.0/${name}-${triple}.zst`;
  return {
    url: file("codex"),
    size,
    sha256,
    binarySize,
    binarySha256,
    helper: {
      program: CODEX_HELPER,
      url: file(CODEX_HELPER),
      size: helper[0],
      sha256: helper[1],
      binarySize: helper[2],
      binarySha256: helper[3],
    },
  };
};
const grok = (
  platform: string,
  size: number,
  sha256: string,
  binarySize: number,
  binarySha256: string,
): EngineBuild => ({ url: `https://x.ai/cli/grok-1.0.121-${platform}.zst`, size, sha256, binarySize, binarySha256 });

const CODEX_LINUX_X64 = codex(
  "x86_64-unknown-linux-musl",
        94462980,
        "f23628aea0d7a2f5c42e74dcd844cb3694fc950871a4eefcae456fb91889892d",
        317412152,
        "046cfe6da4cb02263537141873d63f8a7b457062aabc4a47d99a08c37ccec51b",
        [17892255, "a80f727ee1738e0814640e747b6d3c10b9becd88d9db1e1c5be27c86ff37982b", 58960408, "9bfdaf2e6b076332cef23bc463e7546688400a5cb2ea9ccce45d31c0be907012"],
);
const CODEX_LINUX_ARM64 = codex(
  "aarch64-unknown-linux-musl",
        93759288,
        "86a0ec0e3dbf19e3e8c202006d9d373f901bea4b4448725e0bdbb0f617fb9f76",
        312354336,
        "d18547f82cd1c96d6610efd397cf313a64da3803bc2ee037fe20002ff65d624e",
        [17935810, "61a8ff5b6fcd450c02ed18e01eb3e166038893dab7ca0d61cc16f1835aa444cb", 61991256, "5b04ca9d454276596cfe9eae0b86122f6ce48cf999162dd72de374df59745773"],
);
const GROK_LINUX_X64 = grok(
  "linux-x86_64",
        66443156,
        "95710fbf0e258087f923294656d34496abf3fef3855dd3210ef333dc1eecd7a5",
        239836552,
        "b48a03c0a62215091e2088eaa7c4bb3d77ce56b6b6509d2d308edb936a839374",
);
const GROK_LINUX_ARM64 = grok(
  "linux-aarch64",
        62426338,
        "5e2b8c6d64cadaa0c0c35eaa60dbd438a93024d0251b8b7e689b73577feabd4d",
        207223248,
        "ba7d499d0c5fad5f1d4747403553c07f1617572133799a10c848896d13be595b",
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
        [15703506, "6188c13ec8b970e09ecd038af1d4ea3c382a9084598ff780a181c3f84fb5036f", 59711888, "00038cc642d3e9ffe1d0418f984aa3c2947639db734116958d767293149fecad"],
      ),
      "darwin-x64": codex(
        "x86_64-apple-darwin",
        96358033,
        "fe1e6f32fc3860b728a30bfa98c46df3aab43b42c72f1ce644a540d472eb94c8",
        323827360,
        "7ce6b3eb5897d4606b5640a6ebafd35ff8dc991108843feff05ce29abb081eaa",
        [17039693, "ca5377040d63be9a5c6de1d9be0a9c453359fe88504083a6b06a2b202d3e110c", 62428864, "bb3f80ed65793296411add88f6a63786db9e0f8032cf254c5351b68b69edbeac"],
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
        [20549263, "f3aca50f18a4690eaa1538729f9d0c3604c2f790db206e5c54e822f5e789467d", 68006704, "117cfe4509a3f0510c40962d47e8032203caf97e3406a9d516306e92118e8936"],
      ),
      "win32-arm64": codex(
        "aarch64-pc-windows-msvc.exe",
        96740586,
        "619006c0dcd12d54ea551e72a42d51f750f40a287142cd7395f4eca6c598ad6f",
        348007728,
        "f2e2da1d579b6e5793345761d3344b82fabd907974ce3bc8e5764f2c80ea6e8b",
        [19404505, "d5e528b895359444ca1025e4e7d49231dd7b02b6e8dfdb0b023fe2c315b3e303", 63601456, "6d2a3f9430f9be8572c0e7de85015168d98d45ee46dd507abb79f7bbf7d733b0"],
      ),
    },
  },
  grok: {
    program: "grok",
    version: "1.0.121",
    hosts: ["x.ai"],
    builds: {
      "darwin-arm64": grok(
        "macos-aarch64",
        61919234,
        "a64eb30883eced19c339c26432cc529c8502facffc44956eb16d7f3e58a50140",
        228975952,
        "b4d6c57a65a98e839882b7487e9c4bada29ab6f3a29dfe689180c8a5e2130010",
      ),
      "darwin-x64": grok(
        "macos-x86_64",
        66366615,
        "f1aa2b48c9ac793be1b013484ca61bed712363784a3642f888333b028835ab22",
        236550288,
        "9356d0c7059303505bdf58b435d4adafc0a4d79a23eb78238ec6611bcd015e4e",
      ),
      "linux-x64": GROK_LINUX_X64,
      "linux-x64-musl": GROK_LINUX_X64,
      "linux-arm64": GROK_LINUX_ARM64,
      "linux-arm64-musl": GROK_LINUX_ARM64,
      // taken from the files (xAI publishes no sums); the .exe.zst unpacks to the same bytes as the plain .exe its own installer fetches
      "win32-x64": grok(
        "windows-x86_64.exe",
        61590083,
        "35fd0dfa8c9b9f5dcffe5d22428c24444aca67bc30584339e63c2d3fba8cb565",
        216635536,
        "21b75f60325130f0beb1ade482712e74cfe5a8bb0bc8bac15a29fba16b60c64c",
      ),
      "win32-arm64": grok(
        "windows-aarch64.exe",
        58285896,
        "2b255d9068a2dc414e2e0344e2db5fb3726aa0f6195aea4f0da70ab3aaef8515",
        184440976,
        "9030f05c5aaaaad8a889a794a47b598e62690efee9a1976019a3fa9868705f85",
      ),
    },
  },
});

/** The pin of a program Vyre can install, or undefined. */
export const pinOf = (program: string): EnginePin | undefined =>
  Object.hasOwn(ENGINE_PINS, program) ? ENGINE_PINS[program as EnginePin["program"]] : undefined;
