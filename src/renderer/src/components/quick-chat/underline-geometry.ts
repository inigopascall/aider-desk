export type Rect = { left: number; right: number; top: number; bottom: number };

export type Fragment = {
  chatId: string;
  block: object;
  rect: Rect;
  backgrounds: Rect[];
  clips: Rect[];
};

export type Stroke = { chatId: string; left: number; top: number; width: number };

type Group = { fragments: Fragment[]; top: number; bottom: number };

const positive = (rect: Rect) => rect.right > rect.left && rect.bottom > rect.top;

export const computeUnderlines = (fragments: Fragment[], origin: { left: number; top: number }): Stroke[] => {
  const valid = fragments.filter((fragment) => positive(fragment.rect)).sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
  const groups: Group[] = [];

  valid.forEach((fragment) => {
    const previous = groups.find(
      (group) =>
        group.fragments[0].chatId === fragment.chatId &&
        group.fragments[0].block === fragment.block &&
        fragment.rect.top < group.bottom &&
        fragment.rect.bottom > group.top,
    );
    if (!previous) {
      groups.push({ fragments: [fragment], top: fragment.rect.top, bottom: fragment.rect.bottom });
      return;
    }
    previous.fragments.push(fragment);
    previous.top = Math.max(previous.top, fragment.rect.top);
    previous.bottom = Math.min(previous.bottom, fragment.rect.bottom);
  });

  return groups.flatMap((group) => {
    const left = Math.min(...group.fragments.map(({ rect }) => rect.left));
    const right = Math.max(...group.fragments.map(({ rect }) => rect.right));
    let bottom = Math.max(...group.fragments.map(({ rect }) => rect.bottom));
    group.fragments.forEach((fragment) => {
      fragment.backgrounds
        .filter((background) => background.top < fragment.rect.bottom && background.bottom > fragment.rect.top)
        .forEach((background) => {
          bottom = Math.max(bottom, background.bottom);
        });
    });
    const top = Math.ceil(bottom + 1);
    const clip = group.fragments.reduce<Rect>(
      (current, fragment) =>
        fragment.clips.reduce(
          (inner, next) => ({
            left: Math.max(inner.left, next.left),
            right: Math.min(inner.right, next.right),
            top: Math.max(inner.top, next.top),
            bottom: Math.min(inner.bottom, next.bottom),
          }),
          current,
        ),
      { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity },
    );
    const clippedLeft = Math.max(left, clip.left);
    const clippedRight = Math.min(right, clip.right);
    if (top < clip.top || top + 2 > clip.bottom || clippedRight <= clippedLeft) {
      return [];
    }
    return [
      {
        chatId: group.fragments[0].chatId,
        left: clippedLeft - origin.left,
        top: top - origin.top,
        width: clippedRight - clippedLeft,
      },
    ];
  });
};
