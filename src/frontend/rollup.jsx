import React, { useEffect, useState } from 'react';
import {
  Box,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  useProductContext,
  xcss,
} from '@forge/react';
import { call, describeError } from './call.js';
import { renderRoot } from './reconciler.js';

const rowCard = xcss({
  backgroundColor: 'color.background.neutral',
  padding: 'space.150',
  borderRadius: 'border.radius',
});

const RollupPage = () => {
  const context = useProductContext();
  const siteUrl = context?.siteUrl || '';
  const [state, setState] = useState({ phase: 'loading', rollup: null, error: null });

  useEffect(() => {
    let cancelled = false;
    call('getRollup')
      .then((rollup) => {
        if (!cancelled) setState({ phase: 'ready', rollup, error: null });
      })
      .catch((error) => {
        if (!cancelled) setState({ phase: 'error', rollup: null, error: describeError(error) });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.phase === 'loading') {
    return (
      <Stack space="space.100">
        <Spinner label="Checking releases" />
        <Text>Checking releases</Text>
      </Stack>
    );
  }

  if (state.phase === 'error' || !state.rollup) {
    return (
      <SectionMessage appearance="warning" title="Can't verify">
        <Text>Release tickets could not be read.</Text>
        {state.error ? <Text>{`Details: ${state.error}`}</Text> : null}
      </SectionMessage>
    );
  }

  const { rollup } = state;
  if (rollup.error) {
    return (
      <SectionMessage appearance="warning" title="Can't verify">
        <Text>{rollup.error}</Text>
      </SectionMessage>
    );
  }

  return (
    <Stack space="space.200">
      <Heading size="medium">Release Receipt</Heading>
      <Text>
        {`Verdicts for release tickets in ${rollup.projectKey}, grouped by fix version. A version is all sealed only when every listed release is verified and its receipt is intact.`}
      </Text>
      {!rollup.complete ? (
        <SectionMessage appearance="warning" title="Incomplete rollup">
          <Text>More than 25 release tickets match. This page does not claim the rest are verified.</Text>
        </SectionMessage>
      ) : null}
      {rollup.groups.length === 0 ? (
        <SectionMessage appearance="information" title="No release tickets">
          <Text>No issues labelled rr-release are in this project. Run the seed, then open this page again.</Text>
        </SectionMessage>
      ) : null}
      {rollup.groups.map((group) => (
        <Stack space="space.100" key={group.version}>
          <Heading size="small">
            {group.version}
            {rollup.complete && group.settled ? ' · all sealed' : ''}
          </Heading>
          {group.rows.map((row) => (
            <Box xcss={rowCard} key={`${group.version}-${row.key}`}>
              <Stack space="space.050">
                <Inline space="space.100" alignBlock="center">
                  <Text>
                    {row.key ? (
                      <Link href={siteUrl ? `${siteUrl}/browse/${row.key}` : row.urlPath} openNewTab>
                        {row.key}
                      </Link>
                    ) : 'Release'}
                    {row.summary ? ` ${row.summary}` : ''}
                  </Text>
                  <Lozenge appearance={row.lozenge} maxWidth={180}>{row.lozengeText}</Lozenge>
                </Inline>
                {row.headline && row.headline !== row.lozengeText ? <Text>{row.headline}</Text> : null}
                {row.reason ? <Text>{row.reason}</Text> : null}
              </Stack>
            </Box>
          ))}
        </Stack>
      ))}
    </Stack>
  );
};

export default RollupPage;

// UI Kit only shows something once the entry module hands its root to the reconciler.
renderRoot(
  <React.StrictMode>
    <RollupPage />
  </React.StrictMode>,
);
