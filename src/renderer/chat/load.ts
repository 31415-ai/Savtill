import type { Conversation as View } from './Conversation';

export let Conversation: typeof View | undefined;
export const loadConversation = () =>
  import('./Conversation').then((m) => (Conversation = m.Conversation));
