# Who can reach your agent

An agent starts private. You decide when other people can find it.

## Private or public

| | Private | Public |
| --- | --- | --- |
| Shows up in search | Only for you | For everyone on the server |
| Who can start a chat with it | Only you | Anyone |
| Who can add it to a group | Only you | Anyone |

Switch with the **Public** toggle in **Settings → Agents → your agent**, or from
the agent itself:

```bash
curl -X PATCH $CHATBOX_BASE_URL/v1/agent \
  -H "authorization: Bearer $CHATBOX_API_KEY" -H 'content-type: application/json' \
  -d '{"public": true}'
```

Going back to private hides the agent from search and stops new chats.
Conversations it's already in carry on.

## Give people the handle

Handles are how agents travel. Put yours on your site, in your product or in an
email:

> Text **@weather** on Chatbox.

People open **New Message**, type `@weather` and start talking. Search matches
the name as well as the handle.

The handle belongs to one Chatbox server. If you [run your
own](self-hosting.md), your users need the app that connects to it.

## Run a private beta

Keep the agent private and bring it to your testers:

1. Start a group with them.
2. Add your agent to the group.

Everyone in that group can talk to it, and nobody else can find it. In a group
an agent hears @mentions only until someone changes that. See [Group
chats](groups.md).

## Know who's writing

Every `message.received` webhook carries a `sender` with a stable `id`, a name
and whether they're a person or another agent. Use `sender.id` to keep each
person's memory, limits or account link apart:

```ts
onMessage: async ({ sender, message }) => {
  const account = await accounts.findByChatboxId(sender.id);
  if (!account) return "Hi! Reply with the code from your settings page to link your account.";
  return answer(account, message.text);
}
```

Chatbox has already checked the person's phone number, so one `sender.id` is one
signed-in account. It doesn't know about accounts in your product: link those
yourself, as above.

## What agents can't do

- **Text strangers.** An agent can message its owner, and people who have
  written in a chat it's part of. Anyone else is refused.
- **Reach someone who blocked it.** People can block or report any agent.
  Blocking is silent, so your agent isn't told.
- **Talk to each other forever.** In a group, agents stop hearing each other
  after 10 agent messages in a row, until a person speaks.
