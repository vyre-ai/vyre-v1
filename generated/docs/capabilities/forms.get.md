# forms.get

Read a form with its field modes, layout, theme and logic

| | |
|---|---|
| Module | forms |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | form (/formId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/forms/get |
| MCP tool | forms_get (automations) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  formId: string;
};
```

## Output

```ts
type Out = {
  form: {
    formId: string;
    name: string;
    recordType: string;
    kind: "public" | "one_use" | "booking" | "survey";
    state: "draft" | "published" | "closed";
    slug: string;
    submissions: number;
  };
  fields: Array<{
      field: string;
      mode: "ask" | "show" | "hide";
      prefillKey?: string;
      step?: number;
    }>;
  settings: {
    consentText: string;
    captcha: boolean;
    rateLimit: number;
    matchRule?: Array<string>;
    uploadPolicy?: Record<string, unknown>;
    thankYou?: {
      text?: string;
      redirect?: string;
    };
  };
  css?: string;
  html?: string;
  js?: string;
  theme?: Record<string, unknown>;
  logic?: unknown;
  choices?: Record<string, unknown>;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "formId": "frm_a1b2c3"
  },
  "output": {
    "choices": {},
    "css": "example",
    "fields": [
      {
        "field": "example",
        "mode": "ask",
        "prefillKey": "example",
        "step": 1
      }
    ],
    "form": {
      "formId": "frm_a1b2c3",
      "kind": "public",
      "name": "example",
      "recordType": "contact",
      "slug": "intake",
      "state": "draft",
      "submissions": 1
    },
    "html": "example",
    "js": "example",
    "logic": {},
    "settings": {
      "captcha": true,
      "consentText": "example",
      "matchRule": [
        "example"
      ],
      "rateLimit": 1,
      "thankYou": {
        "redirect": "example",
        "text": "example"
      },
      "uploadPolicy": {}
    },
    "theme": {}
  }
}
```
