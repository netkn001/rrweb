/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { fromBinary } from '@bufbuild/protobuf';
import {
  EventType,
  NodeType,
  type elementNode,
  type fullSnapshotEvent,
  type serializedNodeWithId,
} from '@rrweb/types';
import { createMirror, rebuild, snapshot } from 'rrweb-snapshot';
import { decodeEventBatch, encodeEventBatch } from '../src/codec';
import { decodeEventFrame, inspectEventFrame } from '../src/frame';
import { EventBatchSchema } from '../src/gen/rrweb_pb';
import { createEventStreamEncoder } from '../src/stream';

function findElements(
  root: serializedNodeWithId,
  predicate: (node: elementNode & { id: number }) => boolean,
): Array<elementNode & { id: number }> {
  const matches: Array<elementNode & { id: number }> = [];
  const stack: serializedNodeWithId[] = [root];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.type === NodeType.Element) {
      if (predicate(current)) matches.push(current);
      for (const child of current.childNodes) stack.push(child);
    } else if (current.type === NodeType.Document) {
      for (const child of current.childNodes) stack.push(child);
    }
  }
  return matches;
}

describe('rrweb-snapshot real DOM integration', () => {
  it('encodes real rrweb-snapshot DOM (Shadow DOM, blocked element without class, blank iframe, styles) with zero genericData fallback', () => {
    document.head.innerHTML = `
      <style>.hero { color: crimson; font-weight: 700; }</style>
      <link rel="stylesheet" disabled href="data:text/css,body{color:black}" />
    `;
    document.body.innerHTML = `
      <main class="hero">
        <!-- marker comment -->
        <div id="secret">sensitive content</div>
        <iframe id="blank-frame"></iframe>
        <div id="shadow-host"></div>
        <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle></svg>
        <input type="checkbox" checked />
        <textarea>hello world</textarea>
      </main>
    `;

    const shadowHost = document.getElementById('shadow-host')!;
    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    shadowRoot.innerHTML = `<style>:host { display: block; }</style><p class="inside">shadow content</p>`;

    const secretEl = document.getElementById('secret')!;
    secretEl.getBoundingClientRect = () =>
      ({
        width: 120,
        height: 40,
        top: 0,
        left: 0,
        right: 120,
        bottom: 40,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect);

    const mirror = createMirror();
    const snapped = snapshot(document, {
      mirror,
      blockSelector: '#secret',
    });
    expect(snapped).not.toBeNull();

    // Confirm real snapshot() indeed produced undefined `class` on the blocked div
    const blockedNodes = findElements(
      snapped!,
      (node) => node.attributes.rr_width === '120px',
    );
    expect(blockedNodes).toHaveLength(1);
    expect('class' in blockedNodes[0].attributes).toBe(true);
    expect(blockedNodes[0].attributes.class).toBeUndefined();

    const event: fullSnapshotEvent & { timestamp: number } = {
      type: EventType.FullSnapshot,
      timestamp: 1700000001000,
      data: {
        node: snapped!,
        initialOffset: { top: 0, left: 0 },
      },
    };

    const batchBytes = encodeEventBatch({
      sessionId: 'real-dom-1',
      sequence: 0,
      events: [event],
    });
    const rawBatch = fromBinary(EventBatchSchema, batchBytes);
    expect(rawBatch.events).toHaveLength(1);
    expect(rawBatch.events[0].payload.case).toBe('fullSnapshotData');
    expect(rawBatch.keys).toEqual([]);

    const decodedBatch = decodeEventBatch(batchBytes);
    expect(decodedBatch.events[0]).toEqual(JSON.parse(JSON.stringify(event)));

    // Also verify end-to-end streaming frame with auto compression
    const frames: Uint8Array[] = [];
    const encoder = createEventStreamEncoder({
      sessionId: 'real-dom-1',
      compression: { mode: 'auto', thresholdBytes: 128 },
      emit: (frame) => frames.push(frame),
    });
    encoder.add(event);
    expect(frames).toHaveLength(1);
    expect(inspectEventFrame(frames[0]).containsFullSnapshot).toBe(true);
    const decodedFrame = decodeEventFrame(frames[0]);
    expect(decodedFrame.events[0]).toEqual(JSON.parse(JSON.stringify(event)));

    // Verify rrweb-snapshot rebuild() accepts the decoded tree cleanly
    const targetDoc = document.implementation.createHTMLDocument('replay');
    const targetMirror = createMirror();
    const rebuilt = rebuild(
      (decodedFrame.events[0] as fullSnapshotEvent).data.node,
      {
        doc: targetDoc,
        mirror: targetMirror,
      },
    );
    expect(rebuilt).not.toBeNull();
    const rebuiltBlocked = targetDoc.querySelector('main > div');
    expect(rebuiltBlocked?.getAttribute('style')).toContain('width: 120px');
    expect(rebuiltBlocked?.getAttribute('style')).toContain('height: 40px');
    const rebuiltShadowHost = targetDoc.getElementById('shadow-host');
    expect(
      rebuiltShadowHost?.shadowRoot?.querySelector('.inside')?.textContent,
    ).toBe('shadow content');
  });
});
