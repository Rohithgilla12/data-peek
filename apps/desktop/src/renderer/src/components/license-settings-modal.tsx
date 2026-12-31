import {
  CreditCardIcon,
  ErrorIcon,
  ExternalLinkIcon,
  SignOutIcon,
  SpinnerIcon
} from '@/components/icons'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@data-peek/ui'

import { useLicenseStore } from '@/stores/license-store'

interface LicenseSettingsModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function LicenseSettingsModal({ open, onOpenChange }: LicenseSettingsModalProps) {
  const { status, deactivateLicense, openCustomerPortal, isLoading, error } = useLicenseStore()

  if (!status) {
    return null
  }

  const handleDeactivate = async () => {
    const result = await deactivateLicense()
    if (result.success) {
      onOpenChange(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Pro license</DialogTitle>
          <DialogDescription>
            Thank you for supporting data-peek. It is now free for personal and commercial use, so
            your app keeps working and there is nothing to renew.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="space-y-2 rounded-lg border p-4 text-sm">
            {status.email && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Email</span>
                <span>{status.email}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-muted-foreground">Type</span>
              <span className="capitalize">{status.type}</span>
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
              <ErrorIcon className="mt-0.5 size-4 shrink-0" />
              {error}
            </div>
          )}
        </div>

        <DialogFooter className="flex-col gap-2 sm:flex-row">
          <Button
            variant="outline"
            className="gap-2"
            onClick={openCustomerPortal}
            disabled={isLoading}
          >
            {isLoading ? (
              <SpinnerIcon className="size-4 animate-spin" />
            ) : (
              <CreditCardIcon className="size-4" />
            )}
            Billing history
            <ExternalLinkIcon className="size-3" />
          </Button>
          <Button
            variant="ghost"
            className="gap-2 text-muted-foreground"
            onClick={handleDeactivate}
            disabled={isLoading}
          >
            <SignOutIcon className="size-4" />
            Remove from this device
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
