import { useTranslation } from '@pancakeswap/localization'
import {
  ButtonMenu,
  ButtonMenuItem,
  CircleLoader,
  Dots,
  FlexGap,
  ModalV2,
  ModalV2Props,
  MotionModal,
  Text,
} from '@pancakeswap/uikit'
import { useSetAtom } from 'jotai'
import { useCallback, useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { useSwitchNetwork } from 'hooks/useSwitchNetwork'
import { resetHarvestStatusAtom } from './state/atoms'
import { EvmHarvestPanel } from './EvmHarvestPanel'
import { SolanaHarvestPanel } from './SolanaHarvestPanel'
import { useHarvestModalData } from './hooks/useHarvestModalData'

export { useHarvestModalData } from './hooks/useHarvestModalData'
export { TotalEarningsBanner } from './TotalEarningsBanner'
export { HarvestModalContext, useOpenHarvestModal } from './HarvestModalContext'

type HarvestTab = 'evm' | 'solana'

interface HarvestEarningsModalProps extends Pick<ModalV2Props, 'isOpen' | 'onDismiss'> {}

export function HarvestEarningsModal({ isOpen, onDismiss }: HarvestEarningsModalProps) {
  const { t } = useTranslation()
  const resetStatus = useSetAtom(resetHarvestStatusAtom)
  const { publicKey: solanaPublicKey } = useWallet()
  const { switchNetwork } = useSwitchNetwork()

  const hasSolanaWallet = Boolean(solanaPublicKey)
  const [activeTab, setActiveTab] = useState<HarvestTab>('evm')

  const {
    v3HarvestPositions,
    infinityHarvestPositions,
    v2Positions,
    stablePositions,
    v3StakedTokenIds,
    v2Targets,
    v2StableEarningsByKey,
    otherChainsWithRewards,
    solanaPositions,
    solanaTotalEarningsUSD,
    solanaHarvestTargets,
    isCurrentChainEvmLoading,
    isOtherChainsEvmLoading,
    solanaLoading,
  } = useHarvestModalData()

  const handleDismiss = useCallback(() => {
    onDismiss?.()
  }, [onDismiss])

  const handleSwitchChain = useCallback(
    (chainId: number) => {
      resetStatus()
      switchNetwork(chainId)
    },
    [resetStatus, switchNetwork],
  )

  const handleTabChange = useCallback(
    (index: number) => {
      const tab: HarvestTab = index === 0 ? 'evm' : 'solana'
      if (tab === 'solana' && !hasSolanaWallet) return
      setActiveTab(tab)
    },
    [hasSolanaWallet],
  )

  return (
    <ModalV2 isOpen={isOpen} onDismiss={handleDismiss} closeOnOverlayClick>
      <MotionModal
        title={t('Harvest Earnings')}
        headerBorderColor="transparent"
        bodyPadding="0 24px 16px"
        onDismiss={handleDismiss}
        width="480px"
      >
        <FlexGap flexDirection="column" gap="16px" py="3px">
          <ButtonMenu
            activeIndex={activeTab === 'evm' ? 0 : 1}
            onItemClick={handleTabChange}
            scale="sm"
            variant="subtle"
            fullWidth
          >
            <ButtonMenuItem>{t('EVM')}</ButtonMenuItem>
            <ButtonMenuItem disabled={!hasSolanaWallet} style={{ opacity: hasSolanaWallet ? 1 : 0.5 }}>
              {t('Solana')}
            </ButtonMenuItem>
          </ButtonMenu>

          {activeTab === 'evm' && (
            <>
              {isCurrentChainEvmLoading ? (
                <FlexGap alignItems="center" gap="12px" justifyContent="center" py="32px">
                  <CircleLoader size="20px" />
                  <Text color="textSubtle" fontSize="14px">
                    <Dots>{t('Loading positions')}</Dots>
                  </Text>
                </FlexGap>
              ) : (
                <EvmHarvestPanel
                  v3HarvestPositions={v3HarvestPositions}
                  infinityHarvestPositions={infinityHarvestPositions}
                  v2Positions={v2Positions}
                  stablePositions={stablePositions}
                  v3StakedTokenIds={v3StakedTokenIds}
                  v2Targets={v2Targets}
                  v2StableEarningsByKey={v2StableEarningsByKey}
                  otherChainsWithRewards={otherChainsWithRewards}
                  otherChainsLoading={isOtherChainsEvmLoading}
                  onSwitchChain={handleSwitchChain}
                />
              )}
            </>
          )}

          {activeTab === 'solana' && (
            <SolanaHarvestPanel
              isLoading={solanaLoading}
              positions={solanaPositions}
              totalEarningsUSD={solanaTotalEarningsUSD}
              harvestTargets={solanaHarvestTargets}
            />
          )}
        </FlexGap>
      </MotionModal>
    </ModalV2>
  )
}
