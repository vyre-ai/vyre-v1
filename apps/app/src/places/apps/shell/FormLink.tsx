// The address of a published form or a signed record link, whole, with one press to copy it. The server answers a path when it was not told the Space's address, and a path opens nothing for a client.
import type { ReactElement } from "react";
import { Text, View } from "react-native";
import { copyLinkText, linkOrigin, NO_LINK_WORDS } from "../../../share/rows.ts";
import { notices } from "../../../shell/noticeslot/model.ts";
import { Button, s } from "../../../v2/editor/editor-ui.tsx";

export function FormLink({ url, embed }: { url: string; embed?: string }): ReactElement {
  const whole = url.startsWith("/") ? (linkOrigin() ? `${linkOrigin()}${url}` : "") : url;
  if (!whole) return <Text style={s.text}>{NO_LINK_WORDS}</Text>;
  const code = embed?.replace(`src="${url}"`, () => `src="${whole}"`);
  const copy = (text: string, done: string): void => {
    if (copyLinkText(text)) notices.pass(done);
  };
  return (
    <>
      <Text selectable style={s.text}>
        {whole}
      </Text>
      {code ? (
        <Text selectable style={s.text}>
          {code}
        </Text>
      ) : null}
      <View style={s.actions}>
        <Button title="Copy link" onPress={() => copy(whole, "Link copied.")} />
        {code ? <Button title="Copy website code" onPress={() => copy(code, "Code copied.")} /> : null}
      </View>
    </>
  );
}
