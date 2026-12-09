import React, { useCallback, useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  Button,
  Code,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  useProductContext,
} from '@forge/react';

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
        if (!cancelled) setState({ phase: 'error', receipt: null, sealError: null });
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

  if (state.phase === 'loading') {
    return (
      <Stack space="space.100">
        <Spinner label="Checking release evidence" />
        <Text>Checking release evidence</Text>
      </Stack>
    );
  }

  if (state.phase === 'error' || !state.receipt) {
    return (
      <SectionMessage appearance="warning" title="Can't verify">
        <Text>Jira could not be read, so this release cannot be verified.</Text>
      </SectionMessage>
    );
  }

  const receipt = state.receipt;
  return (
    <Stack space="space.200">
      <Inline alignBlock="center" spread="space-between">
        <Heading size="small">Release Receipt</Heading>
        <Lozenge appearance={receipt.lozenge}>{receipt.lozengeText}</Lozenge>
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
      {receipt.isRelease ? <ReleaseBody receipt={receipt} siteUrl={siteUrl} /> : null}
      <Inline space="space.100" alignBlock="center">
        {receipt.canSeal ? (
          <Button appearance="primary" isDisabled={sealing} onClick={seal}>
            {sealing ? 'Sealing receipt' : receipt.sealLabel}
          </Button>
        ) : null}
        <Button appearance="subtle" onClick={() => setReload((value) => value + 1)}>
          Check again
        </Button>
      </Inline>
    </Stack>
  );
};

const ReleaseBody = ({ receipt, siteUrl }) => (
  <Stack space="space.200">
    <Stack space="space.050">
      <Text>
        <Strong>Release build</Strong>
      </Text>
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
        <Stack space="space.050" key={`${report.id || ''}-${report.key || report.comparison}`}>
          <Text>
            {report.key ? <IssueLink siteUrl={siteUrl} issueKey={report.key} /> : <Strong>Linked report</Strong>}
            {` · ${report.mark}`}
            {' · '}
            <Code>{report.buildDisplay}</Code>
            {` · ${report.resultDisplay}`}
          </Text>
          <Text>{report.comparison}</Text>
        </Stack>
      ))}
    </Stack>
    {receipt.changes?.length ? (
      <Stack space="space.050">
        <Heading size="small">What changed</Heading>
        {receipt.changes.map((change) => (
          <Text key={change.text}>{change.text}</Text>
        ))}
      </Stack>
    ) : null}
    {receipt.receipt ? (
      <Stack space="space.050">
        <Heading size="small">Sealed receipt</Heading>
        <Text>
          {`Sealed by ${receipt.receipt.verifierDisplayName} at ${receipt.receipt.sealedAtDisplay}.`}
        </Text>
        <Text>
          {`Compared ${receipt.model.buildField} ${receipt.receipt.buildDisplay} with ${receipt.receipt.reports.map((report) => `${report.key} ${report.resultDisplay} on ${report.buildDisplay}, updated ${report.updatedDisplay}`).join('; ')}.`}
        </Text>
      </Stack>
    ) : null}
    {receipt.history?.length ? (
      <Stack space="space.050">
        <Heading size="small">History</Heading>
        {receipt.history.map((entry) => (
          <Text key={`${entry.sealedAt}-${entry.summary}`}>
            {`${entry.verifierDisplayName} sealed ${entry.buildDisplay} at ${entry.sealedAtDisplay}. ${entry.summary}.`}
          </Text>
        ))}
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
