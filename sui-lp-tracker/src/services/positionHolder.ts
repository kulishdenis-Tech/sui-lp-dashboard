/**
 * Whose LP position is it?
 *
 * A withdrawal from a strategy vault (AlphaFi and the like) emits the pool's own liquidity events for the
 * vault's position. To an event scan that looks like a closed position of this wallet, and its history by
 * object id is the vault's: other people's deposits and the bot's rebalances, tens of thousands of dollars.
 */
import { suiGraphqlRequest } from '@/services/suiData/graphqlClient'
import { normalizeSuiAddress } from '@mysten/sui/utils'
import type { PositionEvent } from '@/types'

export type PositionHolder = 'own' | 'strategy' | 'unknown'

const QUERY = `query PositionHolder($digest: String!) {
  transaction(digest: $digest) {
    sender { address }
    effects {
      objectChanges(first: 50) {
        pageInfo { hasNextPage }
        nodes {
          address
          inputState { owner { __typename ... on AddressOwner { address { address } } } }
          outputState { owner { __typename ... on AddressOwner { address { address } } } }
        }
      }
    }
  }
}`

type Owner = { __typename?: string; address?: { address?: string } | null } | null
type Reply = {
	transaction: {
		sender: { address: string } | null
		effects: {
			objectChanges: {
				pageInfo: { hasNextPage: boolean }
				nodes: { address: string; inputState: { owner?: Owner } | null; outputState: { owner?: Owner } | null }[]
			} | null
		} | null
	} | null
}

const MAX_TX = 8
const norm = (a: string) => {
	try {
		return normalizeSuiAddress(a)
	} catch {
		return a.toLowerCase()
	}
}

/**
 * 'own': this wallet opened or funded the position itself, or held the NFT in one of the transactions.
 * 'strategy': the wallet's own transaction moved its liquidity while the NFT sat inside another contract.
 */
export async function positionHolder(
	walletRaw: string,
	positionIdRaw: string,
	events: readonly Pick<PositionEvent, 'txDigest' | 'type' | 'timestamp'>[],
	request: (digest: string) => Promise<Reply> = (digest) => suiGraphqlRequest<Reply>(QUERY, { digest }),
): Promise<PositionHolder> {
	const wallet = norm(walletRaw)
	const positionId = norm(positionIdRaw)
	const byTime = [...events].sort((a, b) => a.timestamp - b.timestamp)
	// The opening transaction settles it for nearly every position, so it goes first.
	const digests = [...new Set(byTime.map((e) => e.txDigest).filter(Boolean))].slice(0, MAX_TX)
	let inside = false
	for (const digest of digests) {
		let tx: Reply['transaction']
		try {
			tx = (await request(digest)).transaction
		} catch {
			return 'unknown'
		}
		if (!tx) continue
		const mine = tx.sender != null && norm(tx.sender.address) === wallet
		const funded = byTime.some((e) => e.txDigest === digest && (e.type === 'open_position' || e.type === 'add_liquidity'))
		if (mine && funded) return 'own'
		const changes = tx.effects?.objectChanges
		const nft = changes?.nodes.find((n) => norm(n.address) === positionId)
		const owners = [nft?.inputState?.owner, nft?.outputState?.owner].filter((o) => o != null)
		if (owners.some((o) => o.__typename === 'AddressOwner' && o.address?.address && norm(o.address.address) === wallet)) return 'own'
		// Old object versions come without an owner; the NFT is still a top-level object of this wallet's transaction.
		if (mine && nft && owners.length === 0) return 'own'
		if (mine && changes && !changes.pageInfo.hasNextPage) inside = true
	}
	return inside ? 'strategy' : 'unknown'
}
