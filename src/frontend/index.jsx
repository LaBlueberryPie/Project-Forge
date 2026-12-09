import React, { useCallback, useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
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

const evidenceCard = xcss({
  backgroundColor: 'color.background.neutral',
  padding: 'space.150',
  borderRadius: 'border.radius',
});

const ReceiptPanel = () => {
  const context = useProductContext();
  const siteUrl = context?.siteUrl || '';
  const [reload, setReload] = useState(0);
  const [sealing, setSealing] = useState(false);
  const [state, setState] = useState({ phase: 'loading', receipt: null, sealError: null });

  useEffect(() => {
    let cancelled = false;
    setState((current) => ({ ...current, phase: 'loading', sealError: null }));
    invoke('getReceipt')
      .then((receipt) => {
        if (!cancelled) setState({ phase: 'ready', receipt, sealError: null });
      })
      .catch(() => {
        if (!cancelled) setState((current) => ({ ...current, phase: 'error' }));
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const seal = useCallback(async () => {
    setSealing(true);
    try {
      const result = await invoke('sealReceipt');
      if (result?.presented) {
        setState({
          phase: 'ready',
          receipt: result.presented,
          sealError: result.ok ? null : (result.error || 'The receipt was not sealed.'),
        });
      } else {
        setState((current) => ({ ...current, sealError: 'The receipt was not sealed.' }));
      }
    } catch {
      setState((current) => ({ ...current, sealError: 'The receipt was not sealed.' }));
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
          <Text>Jira could not be read, so this release cannot be verified.</Text>
        </SectionMessage>
        <Button appearance="subtle" onClick={checkAgain}>Check again</Button>
      </Stack>
    );
  }

  const receipt = state.receipt;
  return (
    <Stack space="space.200">
      <Inline alignBlock="center" spread="space-between">
        <Heading size="small">Release Receipt</Heading>
        <Lozenge appearance={receipt.lozenge} maxWidth={180}>{receipt.lozengeText}</Lozenge>
      </Inline>
      <SectionMessage appearance={receipt.appearance} title={receipt.headline}>
        <Text>{receipt.detail}</Text>
        {receipt.note ? <Text>{receipt.note}</Text> : null}
      </SectionMessage>
      {state.sealError ? (
        <SectionMessage appearance="warning" title="Receipt not sealed">
          <Text>{state.sealError}</Text>
        </SectionMessage>
      ) : null}
      {state.phase === 'error' ? (
        <SectionMessage appearance="warning" title="Can't verify">
          <Text>The latest check failed. The verdict above is the previous result.</Text>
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
