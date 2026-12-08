/**
 * Shown wherever a "book a call" button used to be, on the pages whose whole
 * job is the call. Saying it plainly beats a button that turns people away.
 */
export const BookingsPausedNotice = ({ className = '' }) => (
  <div className={`rounded-[18px] border-[3px] border-[#16130F] bg-[#FFF1B8] shadow-[5px_5px_0_#16130F] px-5 py-5 sm:px-7 sm:py-6 ${className}`}>
    <p className="font-urbanist text-[20px] sm:text-[24px] font-black text-[#16130F] leading-tight">
      Our calls are paused right now
    </p>
    <p className="mt-2 text-[14.5px] sm:text-[15px] text-[#3D3830] max-w-xl">
      We are not taking new counselling calls for the moment. We would rather say so than
      give you a time and not turn up.
    </p>
    <p className="mt-2 text-[14.5px] sm:text-[15px] text-[#3D3830] max-w-xl">
      Write to{' '}
      <a href="mailto:support@unicoach.com" className="font-bold underline decoration-[#D0362E] decoration-2 underline-offset-4">support@unicoach.com</a>
      {' '}and we will answer your questions by email in the meantime.
    </p>
  </div>
);

export default BookingsPausedNotice;
