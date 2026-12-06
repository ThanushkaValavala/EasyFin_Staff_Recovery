import { useEffect, useState } from 'react';
import { Dimensions, Keyboard, Platform } from 'react-native';

/**
 * Tracks the current soft keyboard height (0 when closed).
 * Uses `keyboardWillShow`/`keyboardWillHide` on iOS and
 * `keyboardDidShow`/`keyboardDidHide` on Android, removing listeners on unmount.
 */
export function useKeyboardInset() {
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const isIOS = Platform.OS === 'ios';
    const showEvent = isIOS ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = isIOS ? 'keyboardWillHide' : 'keyboardDidHide';

    let showSub;
    let hideSub;

    try {
      showSub = Keyboard.addListener(showEvent, (event) => {
        const nextHeight = event && event.endCoordinates ? event.endCoordinates.height : 0;
        if (typeof nextHeight === 'number' && Number.isFinite(nextHeight) && nextHeight >= 0) {
          setKeyboardHeight(nextHeight);
        }
      });

      hideSub = Keyboard.addListener(hideEvent, () => {
        setKeyboardHeight(0);
      });
    } catch (_) {
      // Never throw if Keyboard emitter is unavailable
    }

    return () => {
      try {
        if (showSub && typeof showSub.remove === 'function') {
          showSub.remove();
        }
      } catch (_) {}
      try {
        if (hideSub && typeof hideSub.remove === 'function') {
          hideSub.remove();
        }
      } catch (_) {}
    };
  }, []);

  return keyboardHeight;
}

/**
 * Pure computation of the ScrollView `y` offset needed to keep an input
 * (or caret band inside a tall multiline input) completely visible above
 * the soft keyboard with at least `extra` pixels of clearance.
 * Returns `null` when no scroll is needed.
 */
export function computeScrollTargetY({
  inputTop,
  inputHeight,
  currentScrollY = 0,
  scrollViewTop = 0,
  scrollViewHeight,
  windowHeight,
  keyboardHeight,
  keyboardTop,
  extra = 24,
  caretOffsetY = null,
}) {
  if (!Number.isFinite(keyboardHeight) || keyboardHeight <= 0) {
    return null;
  }
  if (
    !Number.isFinite(inputTop) ||
    !Number.isFinite(inputHeight) ||
    !Number.isFinite(scrollViewTop) ||
    !Number.isFinite(scrollViewHeight)
  ) {
    return null;
  }

  let effectiveKeyboardTop = null;
  if (Number.isFinite(keyboardTop)) {
    effectiveKeyboardTop = keyboardTop;
  } else if (Number.isFinite(windowHeight)) {
    effectiveKeyboardTop = windowHeight - keyboardHeight;
  }
  if (!Number.isFinite(effectiveKeyboardTop)) {
    return null;
  }

  const safeExtra = Number.isFinite(extra) ? Math.max(0, extra) : 24;
  const scrollY = Number.isFinite(currentScrollY) ? Math.max(0, currentScrollY) : 0;
  const safeInputHeight = Math.max(0, inputHeight);

  const visibleWindowBottom = Math.min(scrollViewTop + scrollViewHeight, effectiveKeyboardTop);
  const visibleHeight = Math.max(0, visibleWindowBottom - scrollViewTop);
  if (visibleHeight <= 0) {
    return null;
  }

  const visibleTop = scrollY;
  const visibleBottom = scrollY + visibleHeight;
  const safeBottom = visibleBottom - safeExtra;
  const inputBottom = inputTop + safeInputHeight;

  if (inputTop >= visibleTop && inputBottom <= safeBottom) {
    return null;
  }

  if (Number.isFinite(caretOffsetY) && safeInputHeight + safeExtra > visibleHeight) {
    const clampedCaret = Math.max(0, Math.min(safeInputHeight, caretOffsetY));
    const caretTop = inputTop + Math.max(0, clampedCaret - 24);
    const caretBottom = inputTop + Math.min(safeInputHeight, clampedCaret + 24);

    if (caretTop >= visibleTop && caretBottom <= safeBottom) {
      return null;
    }
    if (caretBottom > safeBottom) {
      return Math.max(0, caretBottom + safeExtra - visibleHeight);
    }
    if (caretTop < visibleTop) {
      return Math.max(0, caretTop - safeExtra);
    }
    return null;
  }

  if (inputBottom > safeBottom) {
    return Math.max(0, inputBottom + safeExtra - visibleHeight);
  }
  if (inputTop < visibleTop) {
    return Math.max(0, inputTop - safeExtra);
  }

  return null;
}

/**
 * Estimates vertical caret offset inside a multiline TextInput.
 */
export function estimateCaretOffsetY(text, selectionEnd, boxHeight) {
  if (!Number.isFinite(boxHeight) || boxHeight <= 0) {
    return null;
  }
  const str = typeof text === 'string' ? text : '';
  if (str.length === 0 || !Number.isFinite(selectionEnd) || selectionEnd >= str.length) {
    return boxHeight;
  }
  if (selectionEnd <= 0) {
    return 0;
  }
  const ratio = Math.max(0, Math.min(1, selectionEnd / str.length));
  return Math.round(14 + ratio * Math.max(0, boxHeight - 28));
}

function unwrapRef(refOrNode) {
  if (!refOrNode) return null;
  if (typeof refOrNode === 'object' && 'current' in refOrNode) {
    return refOrNode.current;
  }
  return refOrNode;
}

/**
 * Measures `inputRef` relative to the `ScrollView` content and scrolls only
 * if needed so the whole input (including its bottom edge) sits above the
 * keyboard with at least `extra` pixels of space. Never throws.
 */
export function scrollInputIntoView(scrollRef, inputRef, keyboardHeight, extra = 24, options = {}) {
  try {
    if (!Number.isFinite(keyboardHeight) || keyboardHeight <= 0) {
      return;
    }

    const scrollNode = unwrapRef(scrollRef);
    const inputNode = unwrapRef(inputRef);
    if (!scrollNode || !inputNode || typeof inputNode.measureLayout !== 'function') {
      return;
    }

    const innerNode =
      (typeof scrollNode.getInnerViewRef === 'function' && scrollNode.getInnerViewRef()) ||
      (typeof scrollNode.getInnerViewNode === 'function' && scrollNode.getInnerViewNode()) ||
      scrollNode;

    if (!innerNode) {
      return;
    }

    inputNode.measureLayout(
      innerNode,
      (_left, top, _width, height) => {
        try {
          if (typeof scrollNode.measureInWindow !== 'function') {
            return;
          }
          scrollNode.measureInWindow((_svX, svY, _svWidth, svHeight) => {
            try {
              const windowHeight = Dimensions.get('window')?.height;
              let keyboardTop;
              try {
                const metrics = typeof Keyboard.metrics === 'function' ? Keyboard.metrics() : null;
                if (metrics && Number.isFinite(metrics.screenY) && metrics.screenY > 0) {
                  keyboardTop = metrics.screenY;
                }
              } catch (_) {}

              const runScroll = (currentScrollY) => {
                try {
                  const targetY = computeScrollTargetY({
                    inputTop: top,
                    inputHeight: height,
                    currentScrollY,
                    scrollViewTop: svY,
                    scrollViewHeight: svHeight,
                    windowHeight,
                    keyboardHeight,
                    keyboardTop,
                    extra,
                    caretOffsetY: options && options.caretOffsetY != null ? options.caretOffsetY : null,
                  });

                  if (targetY != null && typeof scrollNode.scrollTo === 'function') {
                    scrollNode.scrollTo({ x: 0, y: targetY, animated: true });
                  }
                } catch (_) {}
              };

              if (options && Number.isFinite(options.scrollY)) {
                runScroll(options.scrollY);
              } else if (
                innerNode &&
                innerNode !== scrollNode &&
                typeof innerNode.measureInWindow === 'function'
              ) {
                innerNode.measureInWindow((_cx, cy) => {
                  const computedScrollY =
                    Number.isFinite(svY) && Number.isFinite(cy) ? Math.max(0, svY - cy) : 0;
                  runScroll(computedScrollY);
                });
              } else {
                runScroll(0);
              }
            } catch (_) {}
          });
        } catch (_) {}
      },
      () => {}
    );
  } catch (_) {}
}
