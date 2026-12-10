import React, { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Button,
  Code,
  Heading,
  Inline,
  Link,
  List,
  ListItem,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  useProductContext,
  xcss,
} from '@forge/react';
import { call, describeError } from './call.js';
import { renderRoot } from './reconciler.js';

const evidenceCard = xcss({
  backgroundColor: 'color.background.neutral',
  padding: 'space.150',
  borderRadius: 'border.radius',
});

const OLD_BROKEN_DETAIL = 'The sealed receipt no longer matches the evidence. Seal a new receipt to record it again.';
const MERGED_BROKEN_DETAIL = 'The sealed receipt no longer matches the evidence. If you accept the evidence as it stands now, seal a new receipt.';

/**
 * The broken-receipt banner gives the re-seal advice once. The panel's resolver and the
 * workflow gate are separate Forge functions; after 2.13.0 the gate returned the new text
 * while the panel still received the 2.12.0 pair (old detail plus a separate note). Normalise
 * that older pair here so the banner reads as one merged line whichever resolver answers.
 */
export function bannerText(receipt) {
  let detail = receipt?.detail;
  let note = receipt?.note || null;
  const broken = receipt?.receiptState === 'broken' || /^Receipt broken/.test(receipt?.headline || '');
  if (broken) {
    if (detail === OLD_BROKEN_DETAIL) detail = MERGED_BROKEN_DETAIL;
    if (note && (note === 'Seal a new receipt if you accept the evidence as it stands now.'
      || note === 'Seal a new receipt to record it again.')) {
      note = null;
    }
  }
  return { detail, note };
}

const ReceiptPanel = () => {
  const context = useProductContext();
  const siteUrl = context?.siteUrl || '';
  const [reload, setReload] = useState(0);
  const [sealing, setSealing] = useState(false);
  const [state, setState] = useState({ phase: 'loading', receipt: null, sealError: null, error: null });

  useEffect(() => {
    let cancelled = false;
    setState((current) => ({ ...current, phase: 'loading', sealError: null }));
    call('getReceipt')
      .then((receipt) => {
        if (cancelled) return;
        if (!receipt || typeof receipt !== 'object') {
          setState((current) => ({ ...current, phase: 'error', error: 'The app returned no verdict.' }));
        } else {
          setState({ phase: 'ready', receipt, sealError: null, error: null });
        }
      })
      .catch((error) => {
        if (!cancelled) setState((current) => ({ ...current, phase: 'error', error: describeError(error) }));
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const seal = useCallback(async () => {
    setSealing(true);
    try {
      const result = await call('sealReceipt');
      if (result?.presented) {
        setState({
          phase: 'ready',
          receipt: result.presented,
          sealError: result.ok ? null : (result.error || 'The receipt was not sealed.'),
        });
      } else {
        setState((current) => ({ ...current, sealError: 'The receipt was not sealed.' }));
      }
    } catch (error) {
      setState((current) => ({ ...current, sealError: `The receipt was not sealed. ${describeError(error)}` }));
    } finally {
      setSealing(false);
    }
  }, []);

  const checkAgain = () => setReload((value) => value + 1);
  const busy = sealing || state.phase === 'loading';

  if (state.phase === 'loading' && !state.receipt) {
    return (
      <Stack space="space.100">
        <Spinner label="Checking release evidence" />
        <Text>Checking release evidence</Text>
      </Stack>
    );
  }

  if (!state.receipt) {
    return (
      <Stack space="space.150">
        <SectionMessage appearance="warning" title="Can't verify">
          <Text>Release Receipt could not load this release, so it cannot be verified.</Text>
          {state.error ? <Text>{`Details: ${state.error}`}</Text> : null}
        </SectionMessage>
        <Button appearance="subtle" onClick={checkAgain}>Check again</Button>
      </Stack>
    );
  }

  const receipt = state.receipt;
  const banner = bannerText(receipt);
  return (
    <Stack space="space.200">
      <Inline alignBlock="center" spread="space-between">
        <Heading size="small">Release Receipt</Heading>
        <Lozenge appearance={receipt.lozenge} maxWidth={180}>{receipt.lozengeText}</Lozenge>
      </Inline>
      <SectionMessage appearance={receipt.appearance} title={receipt.headline}>
        <Text>{banner.detail}</Text>
        {banner.note ? <Text>{banner.note}</Text> : null}
      </SectionMessage>
      {state.sealError ? (
        <SectionMessage appearance="warning" title="Receipt not sealed">
          <Text>{state.sealError}</Text>
        </SectionMessage>
      ) : null}
      {state.phase === 'error' ? (
        <SectionMessage appearance="warning" title="Can't verify">
          <Text>The latest check failed. The verdict above is the previous result.</Text>
          {state.error ? <Text>{`Details: ${state.error}`}</Text> : null}
        </SectionMessage>
      ) : null}
      {receipt.isRelease ? <ReleaseBody receipt={receipt} siteUrl={siteUrl} /> : null}
      <Inline space="space.100" alignBlock="center">
        {receipt.canSeal ? (
          <Button appearance="primary" isDisabled={busy} onClick={seal}>
            {sealing ? 'Sealing receipt' : receipt.sealLabel}
          </Button>
        ) : null}
        <Button appearance="subtle" isDisabled={busy} onClick={checkAgain}>
          {state.phase === 'loading' ? 'Checking again' : 'Check again'}
        </Button>
      </Inline>
    </Stack>
  );
};

const ReleaseBody = ({ receipt, siteUrl }) => (
  <Stack space="space.200">
    <Stack space="space.050">
      <Text><Strong>Release build</Strong></Text>
      <Text>
        <Code>{receipt.release.buildDisplay}</Code>
        {` from ${receipt.model.buildField}${receipt.release.key ? ' on ' : ''}`}
        {receipt.release.key ? <IssueLink siteUrl={siteUrl} issueKey={receipt.release.key} /> : null}
      </Text>
    </Stack>
    <Stack space="space.100">
      <Heading size="small">Evidence</Heading>
      {receipt.reports.length === 0 ? <Text>No linked test report.</Text> : null}
      {receipt.reports.map((report) => (
        <Box xcss={evidenceCard} key={`${report.id || ''}-${report.key || report.comparison}`}>
          <Stack space="space.050">
            <Text>
              {report.key ? <IssueLink siteUrl={siteUrl} issueKey={report.key} /> : <Strong>Linked report</Strong>}
              {` · ${report.mark} · `}
              <Code>{report.buildDisplay}</Code>
              {` · ${report.resultDisplay}`}
            </Text>
            <Text>{report.comparison}</Text>
          </Stack>
        </Box>
      ))}
    </Stack>
    {receipt.changes?.length ? (
      <Stack space="space.050">
        <Heading size="small">What changed</Heading>
        <List>
          {receipt.changes.map((change, index) => (
            <ListItem key={`${index}-${change.text}`}>{change.text}</ListItem>
          ))}
        </List>
      </Stack>
    ) : null}
    {receipt.receipt ? (
      <Stack space="space.050">
        <Heading size="small">Sealed receipt</Heading>
        <Text>{`Sealed by ${receipt.receipt.verifierDisplayName} at ${receipt.receipt.sealedAtDisplay}.`}</Text>
        <Text>{`Release ${receipt.model.buildField}: ${receipt.receipt.buildDisplay}.`}</Text>
        <List>
          {receipt.receipt.reports.map((report) => (
            <ListItem key={`${report.key}-${report.updated}`}>
              {`${report.key}: ${report.resultDisplay} on ${report.buildDisplay}, updated ${report.updatedDisplay}.`}
            </ListItem>
          ))}
        </List>
      </Stack>
    ) : null}
    {receipt.history?.length ? (
      <Stack space="space.050">
        <Heading size="small">History</Heading>
        <List>
          {receipt.history.map((entry, index) => (
            <ListItem key={`${entry.sealedAt}-${index}`}>
              {`${entry.verifierDisplayName} sealed ${entry.buildDisplay} at ${entry.sealedAtDisplay}. ${entry.summary}.`}
            </ListItem>
          ))}
        </List>
      </Stack>
    ) : null}
  </Stack>
);

const IssueLink = ({ siteUrl, issueKey }) => (
  <Link href={siteUrl ? `${siteUrl}/browse/${issueKey}` : `/browse/${issueKey}`} openNewTab>
    {issueKey}
  </Link>
);

export default ReceiptPanel;

// UI Kit only shows something once the entry module hands its root to the reconciler.
// Without this call Jira keeps its loading skeleton forever.
renderRoot(
  <React.StrictMode>
    <ReceiptPanel />
  </React.StrictMode>,
);
