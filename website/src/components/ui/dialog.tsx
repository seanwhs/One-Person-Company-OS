import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  className,
  children,
  title,
  description,
  side,
  ...props
}: React.PropsWithChildren<{
  className?: string;
  title: string;
  description?: string;
  /** When set, renders as a side sheet instead of a centred modal. */
  side?: 'left' | 'right' | 'bottom';
}> & Omit<React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>, 'className'>) {
  const sheet = side !== undefined;
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-midnight/45 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
      <DialogPrimitive.Content
        aria-describedby={description ? undefined : 'no-description'}
        className={cn(
          'fixed z-50 border bg-background shadow-lift focus:outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
          sheet
            ? 'flex h-full w-[min(48rem,92vw)] flex-col gap-0 transition-transform duration-300'
            : 'left-1/2 top-1/2 w-[min(92vw,44rem)] max-h-[86vh] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-lg',
          side === 'right' && 'right-0 top-0 data-[state=closed]:slide-out-to-right',
          side === 'left' && 'left-0 top-0 data-[state=closed]:slide-out-to-left',
          side === 'bottom' && 'bottom-0 left-0 top-auto h-auto max-h-[80vh] w-full data-[state=closed]:slide-out-to-bottom',
          className,
        )}
        {...props}
      >
        <div className="flex items-start justify-between gap-4 border-b px-5 py-4">
          <div>
            <DialogPrimitive.Title className="display text-lg leading-tight">{title}</DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="mt-1 text-sm text-muted-foreground">{description}</DialogPrimitive.Description>
            ) : null}
          </div>
          <DialogPrimitive.Close className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" aria-label="Close">
            <X className="size-4" />
          </DialogPrimitive.Close>
        </div>
        <div className={cn('min-h-0 flex-1', sheet ? 'overflow-auto' : '')}>{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogBody({ className, children }: React.PropsWithChildren<{ className?: string }>) {
  return <div className={cn('p-5', className)}>{children}</div>;
}

/** Sheet is Dialog with a side, and is what the simulator opens for rosters and inspectors. */
export const Sheet = Dialog;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;
