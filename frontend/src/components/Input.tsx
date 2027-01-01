import { forwardRef } from 'react'
import { cx } from '../lib/cx'

type Props = React.InputHTMLAttributes<HTMLInputElement> & {
  className?: string
}

// A form field: on the surface with a hairline edge, in the accent while focused.
export const Input = forwardRef<HTMLInputElement, Props>(
  ({ className, ...rest }, ref) => (
    <input
      ref={ref}
      className={cx('field', className)}
      {...rest}
    />
  ),
)
