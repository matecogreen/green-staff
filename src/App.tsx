import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { supabase } from './supabase';

type Employee = {
  id: string;
  employee_code: string;
  full_name: string;
  hire_date: string;
  active: boolean;
  total_previous_service_months: number;
  same_employer_service_months: number;
};

type Driver = {
  id: string;
  full_name: string;
  role: string;
  active: boolean;
};

type LeaveBalanceSnapshot = {
  employee_id: string;
  leave_year: number;
  entitlement_as_of_date: string;
  used_through_date: string;
  entitled_days: number | string;
  used_days: number | string;
  remaining_days: number | string;
};

type LeaveBalance = {
  entitled: number;
  carryOver: number;
  used: number;
  remaining: number;
};

const leaveLabels: Record<string, string> = {
  annual: 'Κανονική ετήσια άδεια',
  sick: 'Αναρρωτική άδεια',
  unpaid: 'Άδεια άνευ αποδοχών',
  marriage: 'Άδεια γάμου',
  childbirth: 'Άδεια λόγω γέννησης τέκνου',
  paternity: 'Άδεια πατρότητας',
  bereavement: 'Άδεια λόγω θανάτου συγγενούς',
  blood_donation: 'Άδεια αιμοδοσίας',
  parental: 'Γονική άδεια',
  special: 'Άλλη ειδική άδεια',
};

function formatDateGreek(value: string | null | undefined): string {
  if (!value) return '—';
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return value;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

function roundLeaveDays(days: number): number {
  return Math.floor(days + 0.5);
}

// Πανελλαδικές υποχρεωτικές αργίες για τον ιδιωτικό τομέα.
// Η ημερομηνία της Δευτέρας του Πάσχα υπολογίζεται δυναμικά (Ορθόδοξο Πάσχα).
function getOrthodoxEasterMonday(year: number): string {
  const a = year % 4;
  const b = year % 7;
  const c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;

  // Ο παραπάνω υπολογισμός δίνει το Ιουλιανό Πάσχα.
  // Προσθήκη 13 ημερών για τη Γρηγοριανή ημερομηνία (έτη 1900–2099).
  const easterSunday = new Date(year, month - 1, day + 13);
  easterSunday.setDate(easterSunday.getDate() + 1);
  return [
    easterSunday.getFullYear(),
    String(easterSunday.getMonth() + 1).padStart(2, '0'),
    String(easterSunday.getDate()).padStart(2, '0'),
  ].join('-');
}

function getGreekPublicHolidays(year: number): Set<string> {
  const fixed = [
    `${year}-01-01`,
    `${year}-01-06`,
    `${year}-03-25`,
    `${year}-05-01`,
    `${year}-08-15`,
    `${year}-10-28`,
    `${year}-12-25`,
    `${year}-12-26`,
  ];
  return new Set([...fixed, getOrthodoxEasterMonday(year)]);
}

function isGreekPublicHoliday(date: Date): boolean {
  const key = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
  return getGreekPublicHolidays(date.getFullYear()).has(key);
}

function countWorkingDays(startDate: string, endDate: string): number {
  if (!startDate || !endDate || endDate < startDate) return 0;
  const current = new Date(startDate + 'T00:00:00');
  const lastDay = new Date(endDate + 'T00:00:00');
  let days = 0;
  while (current <= lastDay) {
    const weekday = current.getDay();
    if (weekday !== 0 && weekday !== 6 && !isGreekPublicHoliday(current)) days++;
    current.setDate(current.getDate() + 1);
  }
  return days;
}

function getCompletedMonths(start: Date, end: Date): number {
  let months =
    (end.getFullYear() - start.getFullYear()) * 12 +
    end.getMonth() -
    start.getMonth();

  if (end.getDate() < start.getDate()) months--;

  return Math.max(0, months);
}

function calculateEntitledLeaveDays(
  employee: Employee,
  year: number
): number {
  const hireDate = new Date(employee.hire_date + 'T00:00:00');
  const hireYear = hireDate.getFullYear();

  if (year < hireYear) return 0;

  const calendarYearNumber = year - hireYear + 1;
  const previousMonths = Number(
    employee.total_previous_service_months || 0
  );

  const yearStart = new Date(year, 0, 1);
  const sameEmployerMonths = getCompletedMonths(hireDate, yearStart);
  const totalMonths = previousMonths + sameEmployerMonths;

  if (calendarYearNumber >= 3) {
    if (totalMonths > 300) return 26;
    if (sameEmployerMonths > 120 || totalMonths >= 144) return 25;
    return 22;
  }

  let entitlement = 0;
  const yearEnd = new Date(year, 11, 31);

  for (
    let date = new Date(
      Math.max(hireDate.getTime(), yearStart.getTime())
    );
    date <= yearEnd;
    date.setDate(date.getDate() + 1)
  ) {
    const monthsAtDate =
      previousMonths + getCompletedMonths(hireDate, date);

    let monthlyRate = 20 / 12;

    if (monthsAtDate > 300) {
      monthlyRate = 26 / 12;
    } else if (
      getCompletedMonths(hireDate, date) > 120 ||
      monthsAtDate >= 144
    ) {
      monthlyRate = 25 / 12;
    } else if (
      calendarYearNumber === 2 &&
      monthsAtDate >= 12
    ) {
      monthlyRate = 21 / 12;
    }

    const daysInMonth = new Date(
      date.getFullYear(),
      date.getMonth() + 1,
      0
    ).getDate();

    entitlement += monthlyRate / daysInMonth;
  }

  return roundLeaveDays(entitlement);
}

function calculateUsedLeaveDays(
  employeeId: string,
  year: number,
  requests: any[],
  periodStart?: string,
  periodEnd?: string
): number {
  const usedDates = new Set<string>();

  requests
    .filter(
      (request) =>
        request.employee_id === employeeId &&
        request.leave_type === 'annual' &&
        request.status === 'approved'
    )
    .forEach((request) => {
      const start = new Date(request.start_date + 'T00:00:00');
      const end = new Date(request.end_date + 'T00:00:00');

      const yearStart = new Date(year, 0, 1);
      const yearEnd = new Date(year, 11, 31);

      const requestedStart = periodStart
        ? new Date(periodStart + 'T00:00:00')
        : yearStart;

      const requestedEnd = periodEnd
        ? new Date(periodEnd + 'T00:00:00')
        : yearEnd;

      const current = new Date(
        Math.max(
          start.getTime(),
          yearStart.getTime(),
          requestedStart.getTime()
        )
      );

      const lastDay = new Date(
        Math.min(
          end.getTime(),
          yearEnd.getTime(),
          requestedEnd.getTime()
        )
      );

      while (current <= lastDay) {
        const day = current.getDay();

        if (day !== 0 && day !== 6 && !isGreekPublicHoliday(current)) {
          const dateString = [
            current.getFullYear(),
            String(current.getMonth() + 1).padStart(2, '0'),
            String(current.getDate()).padStart(2, '0'),
          ].join('-');

          usedDates.add(dateString);
        }

        current.setDate(current.getDate() + 1);
      }
    });

  return usedDates.size;
}

function getAnnualLeaveBalance(
  employee: Employee,
  year: number,
  requests: any[],
  snapshots: LeaveBalanceSnapshot[]
): LeaveBalance {
  const snapshot2026 = snapshots.find(
    (item) =>
      item.employee_id === employee.id &&
      Number(item.leave_year) === 2026
  );

  if (year === 2026) {
    if (!snapshot2026) {
      return {
        entitled: 0,
        carryOver: 0,
        used: 0,
        remaining: 0,
      };
    }

    const decemberUsed = calculateUsedLeaveDays(
      employee.id,
      2026,
      requests,
      '2026-12-01',
      '2026-12-31'
    );

    return {
      entitled: Number(snapshot2026.entitled_days),
      carryOver: 0,
      used: Number(snapshot2026.used_days) + decemberUsed,
      remaining: Math.max(
        0,
        Number(snapshot2026.remaining_days) - decemberUsed
      ),
    };
  }

  if (year === 2027) {
    const decemberUsed2026 = snapshot2026
      ? calculateUsedLeaveDays(
          employee.id,
          2026,
          requests,
          '2026-12-01',
          '2026-12-31'
        )
      : 0;

    const carryOver = snapshot2026
      ? Math.max(
          0,
          Number(snapshot2026.remaining_days) - decemberUsed2026
        )
      : 0;

    const newEntitlement = calculateEntitledLeaveDays(employee, 2027);
    const used2027 = calculateUsedLeaveDays(employee.id, 2027, requests);

    return {
      entitled: newEntitlement,
      carryOver,
      used: used2027,
      remaining: Math.max(
        0,
        newEntitlement + carryOver - used2027
      ),
    };
  }

  const entitled = calculateEntitledLeaveDays(employee, year);
  const used = calculateUsedLeaveDays(employee.id, year, requests);

  return {
    entitled,
    carryOver: 0,
    used,
    remaining: Math.max(0, entitled - used),
  };
}

function App() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const [userEmail, setUserEmail] = useState('');
  const [userRole, setUserRole] = useState<'admin' | 'driver' | null>(null);

  const [activeTab, setActiveTab] = useState<'employees' | 'leaves'>('employees');
  const [driverTab, setDriverTab] = useState<
    'home' | 'balances' | 'new' | 'history' | 'approvedHistory'
  >('home');

  const [employeeSubTab, setEmployeeSubTab] = useState<
    'list' | 'add' | 'drivers'
  >('list');

  const [leaveSubTab, setLeaveSubTab] = useState<
    'new' | 'pending' | 'requests' | 'history' | 'balances'
  >('requests');

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);

  const [leaveBalanceSnapshots, setLeaveBalanceSnapshots] = useState<
    LeaveBalanceSnapshot[]
  >([]);
  const [snapshotLoadError, setSnapshotLoadError] = useState('');

  const [driverName, setDriverName] = useState('');
  const [driverUsername, setDriverUsername] = useState('');
  const [driverPassword, setDriverPassword] = useState('');

  const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
  const [leaveType, setLeaveType] = useState('annual');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveMessage, setLeaveMessage] = useState('');

  const [myLeaveRequests, setMyLeaveRequests] = useState<any[]>([]);
  const [approvedLeaveHistory, setApprovedLeaveHistory] = useState<any[]>([]);
  const [approvedHistorySearch, setApprovedHistorySearch] = useState('');
  const [approvedAnnualLeaveRequests, setApprovedAnnualLeaveRequests] =
    useState<any[]>([]);
  const [annualLeaveLoadError, setAnnualLeaveLoadError] = useState('');
  const [allLeaveRequests, setAllLeaveRequests] = useState<any[]>([]);

  const [requestsEmployeeFilter, setRequestsEmployeeFilter] = useState('all');
  const [driverBalanceSearch, setDriverBalanceSearch] = useState('');
  const [driverHistorySearch, setDriverHistorySearch] = useState('');
  const [adminBalanceSearch, setAdminBalanceSearch] = useState('');
  const [balanceYear, setBalanceYear] = useState(2026);

  const [adminEmployeeId, setAdminEmployeeId] = useState('');
  const [adminLeaveType, setAdminLeaveType] = useState('annual');
  const [adminStartDate, setAdminStartDate] = useState('');
  const [adminEndDate, setAdminEndDate] = useState('');
  const [adminLeaveReason, setAdminLeaveReason] = useState('');
  const [adminLeaveMessage, setAdminLeaveMessage] = useState('');

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');

  const [employeeCode, setEmployeeCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [hireDate, setHireDate] = useState('');
  const [previousMonths, setPreviousMonths] = useState('0');

  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [editCode, setEditCode] = useState('');
  const [editName, setEditName] = useState('');
  const [editHireDate, setEditHireDate] = useState('');
  const [editPreviousMonths, setEditPreviousMonths] = useState('0');

  async function loadEmployees() {
    const { data, error } = await supabase
      .from('employees')
      .select(
        'id, employee_code, full_name, hire_date, active, total_previous_service_months, same_employer_service_months'
      )
      .order('full_name');

    if (error) {
      setMessage('Σφάλμα φόρτωσης εργαζομένων: ' + error.message);
      return;
    }

    setEmployees(data ?? []);
  }

  async function loadLeaveBalanceSnapshots() {
    setSnapshotLoadError('');

    const { data, error } = await supabase
      .from('leave_balance_snapshots')
      .select(
        'employee_id, leave_year, entitlement_as_of_date, used_through_date, entitled_days, used_days, remaining_days'
      )
      .eq('leave_year', 2026);

    if (error) {
      console.error('Load leave balance snapshots error:', error);
      setSnapshotLoadError(
        'Σφάλμα φόρτωσης αρχικών υπολοίπων: ' + error.message
      );
      setLeaveBalanceSnapshots([]);
      return;
    }

    setLeaveBalanceSnapshots(data ?? []);
  }

  async function loadMyLeaveRequests() {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) return;

    const { data, error } = await supabase
      .from('leave_requests')
      .select(`
        id,
        leave_type,
        start_date,
        end_date,
        status,
        reason,
        created_at,
        employee:employees(full_name, employee_code)
      `)
      .eq('submitted_by', user.id)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Load leave requests error:', error);
      setLeaveMessage('Σφάλμα φόρτωσης ιστορικού αιτήσεων.');
      return;
    }

    setMyLeaveRequests(data ?? []);
  }

  async function loadApprovedAnnualLeaveRequests() {
    setAnnualLeaveLoadError('');

    const { data, error } = await supabase
      .from('leave_requests')
      .select('employee_id, leave_type, start_date, end_date, status')
      .eq('leave_type', 'annual')
      .eq('status', 'approved');

    if (error) {
      console.error('Load approved annual leave requests error:', error);
      setAnnualLeaveLoadError(
        'Δεν ήταν δυνατή η φόρτωση των εγκεκριμένων αδειών.'
      );
      setApprovedAnnualLeaveRequests([]);
      return;
    }

    setApprovedAnnualLeaveRequests(data ?? []);
  }

  async function loadApprovedLeaveHistory() {
    const { data, error } = await supabase
      .from('leave_requests')
      .select(`
        id,
        employee_id,
        leave_type,
        start_date,
        end_date,
        status,
        employee:employees(full_name, employee_code)
      `)
      .eq('status', 'approved')
      .order('start_date', { ascending: false });

    if (error) {
      console.error('Load approved leave history error:', error);
      setMessage('Σφάλμα φόρτωσης ιστορικού εγκεκριμένων αδειών: ' + error.message);
      setApprovedLeaveHistory([]);
      return;
    }
    setApprovedLeaveHistory(data ?? []);
  }

  async function loadAllLeaveRequests() {
    const { data, error } = await supabase
      .from('leave_requests')
      .select(`
        id,
        employee_id,
        leave_type,
        start_date,
        end_date,
        status,
        reason,
        admin_note,
        created_at,
        employee:employees(full_name, employee_code),
        submitter:profiles!leave_requests_submitted_by_fkey(full_name)
      `)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Load all leave requests error:', error);
      setMessage('Σφάλμα φόρτωσης αιτήσεων αδειών: ' + error.message);
      return;
    }

    setAllLeaveRequests(data ?? []);
  }

  async function loadDrivers() {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, role, active')
      .eq('role', 'driver')
      .order('full_name');

    if (error) {
      setMessage('Σφάλμα φόρτωσης οδηγών: ' + error.message);
      return;
    }

    setDrivers(data ?? []);
  }

  async function toggleDriverStatus(driver: Driver) {
    const newStatus = !driver.active;

    const confirmed = window.confirm(
      newStatus
        ? `Να ενεργοποιηθεί ο οδηγός ${driver.full_name};`
        : `Να απενεργοποιηθεί ο οδηγός ${driver.full_name};`
    );

    if (!confirmed) return;

    setSaving(true);
    setMessage('');

    const { error } = await supabase
      .from('profiles')
      .update({ active: newStatus })
      .eq('id', driver.id);

    setSaving(false);

    if (error) {
      setMessage('Σφάλμα αλλαγής κατάστασης οδηγού: ' + error.message);
      return;
    }

    setMessage(
      newStatus ? 'Ο οδηγός ενεργοποιήθηκε.' : 'Ο οδηγός απενεργοποιήθηκε.'
    );

    await loadDrivers();
  }

  async function handleAddDriver(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMessage('');
    setSaving(true);

    const { data, error } = await supabase.functions.invoke('create-driver', {
      body: {
        name: driverName.trim(),
        username: driverUsername.trim().toLowerCase(),
        password: driverPassword,
      },
    });

    setSaving(false);

    if (error || data?.error) {
      setMessage(
        'Σφάλμα δημιουργίας οδηγού: ' + (data?.error || error.message)
      );
      return;
    }

    setDriverName('');
    setDriverUsername('');
    setDriverPassword('');
    setMessage('Ο οδηγός δημιουργήθηκε επιτυχώς.');
    await loadDrivers();
  }

  useEffect(() => {
    if (!loggedIn) return;

    loadEmployees();
    loadLeaveBalanceSnapshots();

    if (userRole === 'admin') {
      loadDrivers();
      loadAllLeaveRequests();
    }

    if (userRole === 'driver') {
      loadMyLeaveRequests();
      loadApprovedAnnualLeaveRequests();
      loadApprovedLeaveHistory();
    }
  }, [loggedIn, userRole]);

  async function handleLogin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMessage('');
    setLoading(true);

    if (email.includes('@')) {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error || !data.user) {
        setLoading(false);
        setMessage('Λάθος email ή κωδικός.');
        return;
      }

      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', data.user.id)
        .maybeSingle();

      if (profileError || !profile || profile.role !== 'admin') {
        await supabase.auth.signOut();
        setLoading(false);
        setMessage('Δεν έχετε δικαιώματα διαχειριστή.');
        return;
      }

      setUserRole('admin');
      setUserEmail(data.user.email ?? email);
    } else {
      const { data, error } = await supabase.functions.invoke('driver-login', {
        body: {
          username: email.trim().toLowerCase(),
          password,
        },
      });

      if (
        error ||
        data?.error ||
        !data?.access_token ||
        !data?.refresh_token
      ) {
        setLoading(false);
        setMessage(data?.error || 'Αποτυχία σύνδεσης οδηγού.');
        return;
      }

      const { error: sessionError } = await supabase.auth.setSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token,
      });

      if (sessionError) {
        setLoading(false);
        setMessage('Δεν ήταν δυνατή η ολοκλήρωση της σύνδεσης.');
        return;
      }

      setUserRole('driver');
      setUserEmail(data.user.username);
    }

    setLoading(false);
    setLoggedIn(true);
    setMessage('');
  }

  function startEditing(employee: Employee) {
    setEditingEmployee(employee);
    setEditCode(employee.employee_code);
    setEditName(employee.full_name);
    setEditHireDate(employee.hire_date);
    setEditPreviousMonths(
      String(employee.total_previous_service_months)
    );
    setMessage('');
  }

  async function handleAddEmployee(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMessage('');
    setSaving(true);

    const { error } = await supabase.from('employees').insert({
      employee_code: employeeCode.trim(),
      full_name: fullName.trim(),
      hire_date: hireDate,
      weekly_schedule: '5day',
      employment_type: 'full_time',
      total_previous_service_months: Number(previousMonths),
      same_employer_service_months: 0,
    });

    setSaving(false);

    if (error) {
      setMessage('Σφάλμα προσθήκης: ' + error.message);
      return;
    }

    setEmployeeCode('');
    setFullName('');
    setHireDate('');
    setPreviousMonths('0');
    setMessage('Ο εργαζόμενος προστέθηκε επιτυχώς.');
    await loadEmployees();
  }

  async function handleUpdateEmployee(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingEmployee) return;

    setMessage('');
    setSaving(true);

    const { error } = await supabase
      .from('employees')
      .update({
        employee_code: editCode.trim(),
        full_name: editName.trim(),
        hire_date: editHireDate,
        total_previous_service_months: Number(editPreviousMonths),
        updated_at: new Date().toISOString(),
      })
      .eq('id', editingEmployee.id);

    setSaving(false);

    if (error) {
      setMessage('Σφάλμα ενημέρωσης: ' + error.message);
      return;
    }

    setEditingEmployee(null);
    setMessage('Τα στοιχεία του εργαζομένου ενημερώθηκαν επιτυχώς.');
    await loadEmployees();
  }

  async function toggleEmployeeStatus(employee: Employee) {
    const newStatus = !employee.active;

    const confirmed = window.confirm(
      newStatus
        ? `Να ενεργοποιηθεί ο εργαζόμενος ${employee.full_name};`
        : `Να απενεργοποιηθεί ο εργαζόμενος ${employee.full_name};`
    );

    if (!confirmed) return;

    setMessage('');
    setSaving(true);

    const { error } = await supabase
      .from('employees')
      .update({
        active: newStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('id', employee.id);

    setSaving(false);

    if (error) {
      setMessage('Σφάλμα αλλαγής κατάστασης: ' + error.message);
      return;
    }

    setMessage(
      newStatus
        ? 'Ο εργαζόμενος ενεργοποιήθηκε.'
        : 'Ο εργαζόμενος απενεργοποιήθηκε.'
    );

    await loadEmployees();
  }

  async function handleDeleteEmployee(employee: Employee) {
    const confirmed = window.confirm(
      `Είσαι σίγουρος ότι θέλεις να διαγράψεις τον εργαζόμενο ${employee.full_name}; Η διαγραφή είναι οριστική.`
    );

    if (!confirmed) return;

    setMessage('');
    setSaving(true);

    const { error } = await supabase
      .from('employees')
      .delete()
      .eq('id', employee.id);

    setSaving(false);

    if (error) {
      setMessage('Σφάλμα διαγραφής: ' + error.message);
      return;
    }

    setMessage('Ο εργαζόμενος διαγράφηκε επιτυχώς.');
    await loadEmployees();
    await loadLeaveBalanceSnapshots();
  }

  async function handleSubmitLeaveRequest(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLeaveMessage('');

    if (!selectedEmployeeId || !startDate || !endDate) {
      setLeaveMessage('Συμπλήρωσε όλα τα υποχρεωτικά πεδία.');
      return;
    }

    if (endDate < startDate) {
      setLeaveMessage(
        'Η ημερομηνία λήξης δεν μπορεί να προηγείται της έναρξης.'
      );
      return;
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setLeaveMessage('Η σύνδεσή σου έχει λήξει. Συνδέσου ξανά.');
      return;
    }

    const { error } = await supabase.from('leave_requests').insert({
      employee_id: selectedEmployeeId,
      submitted_by: user.id,
      leave_type: leaveType,
      start_date: startDate,
      end_date: endDate,
      reason: leaveReason.trim() || null,
    });

    if (error) {
      console.error('Leave request error:', error);
      setLeaveMessage('Δεν ήταν δυνατή η υποβολή της αίτησης.');
      return;
    }

    setLeaveMessage('Η αίτηση υποβλήθηκε επιτυχώς!');
    await loadMyLeaveRequests();

    setSelectedEmployeeId('');
    setLeaveType('annual');
    setStartDate('');
    setEndDate('');
    setLeaveReason('');
  }

  async function handleAdminSubmitLeaveRequest(
    e: FormEvent<HTMLFormElement>
  ) {
    e.preventDefault();
    setAdminLeaveMessage('');

    if (!adminEmployeeId || !adminStartDate || !adminEndDate) {
      setAdminLeaveMessage('Συμπλήρωσε όλα τα υποχρεωτικά πεδία.');
      return;
    }

    if (adminEndDate < adminStartDate) {
      setAdminLeaveMessage(
        'Η ημερομηνία λήξης δεν μπορεί να προηγείται της έναρξης.'
      );
      return;
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setAdminLeaveMessage('Η σύνδεσή σου έχει λήξει. Συνδέσου ξανά.');
      return;
    }

    const { error } = await supabase.from('leave_requests').insert({
      employee_id: adminEmployeeId,
      submitted_by: user.id,
      leave_type: adminLeaveType,
      start_date: adminStartDate,
      end_date: adminEndDate,
      reason: adminLeaveReason.trim() || null,
    });

    if (error) {
      setAdminLeaveMessage('Σφάλμα υποβολής: ' + error.message);
      return;
    }

    setAdminLeaveMessage('Η αίτηση δημιουργήθηκε επιτυχώς.');
    setAdminEmployeeId('');
    setAdminLeaveType('annual');
    setAdminStartDate('');
    setAdminEndDate('');
    setAdminLeaveReason('');

    await loadAllLeaveRequests();
  }

  async function handleReviewLeaveRequest(
    requestId: string,
    newStatus: 'approved' | 'rejected'
  ) {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setMessage('Η σύνδεσή σου έχει λήξει. Συνδέσου ξανά.');
      return;
    }

    if (newStatus === 'approved') {
      const request = allLeaveRequests.find((item) => item.id === requestId);
      if (request?.leave_type === 'annual') {
        const employee = employees.find((item) => item.id === request.employee_id);
        if (!employee) {
          setMessage('Δεν βρέθηκαν τα στοιχεία του εργαζομένου. Δεν έγινε η έγκριση.');
          return;
        }

        const firstYear = new Date(request.start_date + 'T00:00:00').getFullYear();
        const lastYear = new Date(request.end_date + 'T00:00:00').getFullYear();
        for (let year = firstYear; year <= lastYear; year++) {
          const yearStart = `${year}-01-01`;
          const yearEnd = `${year}-12-31`;
          const periodStart = request.start_date > yearStart ? request.start_date : yearStart;
          const periodEnd = request.end_date < yearEnd ? request.end_date : yearEnd;
          const requestedDays = countWorkingDays(periodStart, periodEnd);
          const balance = getAnnualLeaveBalance(
            employee, year, allLeaveRequests, leaveBalanceSnapshots
          );
          if (requestedDays > balance.remaining) {
            setMessage(
              `Δεν μπορεί να εγκριθεί η κανονική άδεια του/της ${employee.full_name} για το ${year}. ` +
              `Διαθέσιμο υπόλοιπο: ${balance.remaining} ημέρες. Η αίτηση ζητά ${requestedDays} εργάσιμες ημέρες.`
            );
            return;
          }
        }
      }
    }

    const { error } = await supabase
      .from('leave_requests')
      .update({
        status: newStatus,
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', requestId);

    if (error) {
      console.error('Review leave request error:', error);
      setMessage('Δεν ήταν δυνατή η ενημέρωση της αίτησης: ' + error.message);
      return;
    }

    setMessage(
      newStatus === 'approved'
        ? 'Η αίτηση εγκρίθηκε.'
        : 'Η αίτηση απορρίφθηκε.'
    );

    await loadAllLeaveRequests();
    await loadApprovedAnnualLeaveRequests();
    await loadApprovedLeaveHistory();
  }

  async function handleDeleteLeaveRequest(request: any) {
    const employeeName = request.employee?.full_name || 'τον εργαζόμενο';
    const statusLabel = request.status === 'approved'
      ? 'εγκεκριμένη'
      : request.status === 'pending'
      ? 'εκκρεμή'
      : 'απορριφθείσα';

    const confirmed = window.confirm(
      `Να διαγραφεί οριστικά η ${statusLabel} αίτηση του/της ${employeeName};\n\n` +
      'Αν είναι εγκεκριμένη κανονική άδεια, θα πάψει να αφαιρείται από το υπόλοιπο.'
    );
    if (!confirmed) return;

    const { error } = await supabase
      .from('leave_requests')
      .delete()
      .eq('id', request.id);

    if (error) {
      console.error('Delete leave request error:', error);
      setMessage('Δεν ήταν δυνατή η διαγραφή της αίτησης: ' + error.message);
      return;
    }

    setMessage('Η αίτηση διαγράφηκε επιτυχώς.');
    await loadAllLeaveRequests();
    await loadApprovedAnnualLeaveRequests();
    await loadApprovedLeaveHistory();
    await loadMyLeaveRequests();
  }

  async function handleLogout() {
    const { error } = await supabase.auth.signOut();

    if (error) {
      setMessage('Σφάλμα αποσύνδεσης: ' + error.message);
      return;
    }

    setLoggedIn(false);
    setUserRole(null);
    setEmployees([]);
    setDrivers([]);
    setLeaveBalanceSnapshots([]);
    setSnapshotLoadError('');
    setMyLeaveRequests([]);
    setApprovedLeaveHistory([]);
    setApprovedHistorySearch('');
    setApprovedAnnualLeaveRequests([]);
    setAnnualLeaveLoadError('');
    setAllLeaveRequests([]);
    setEmail('');
    setPassword('');
    setUserEmail('');
    setMessage('');
    setActiveTab('employees');
    setDriverTab('home');
    setEmployeeSubTab('list');
    setLeaveSubTab('requests');
  }

  const filteredEmployees = employees.filter((employee) => {
    const matchesSearch =
      employee.full_name.toLowerCase().includes(search.toLowerCase()) ||
      employee.employee_code.toLowerCase().includes(search.toLowerCase());

    const matchesFilter =
      filter === 'all' ||
      (filter === 'active' && employee.active) ||
      (filter === 'inactive' && !employee.active);

    return matchesSearch && matchesFilter;
  });

  const activeCount = employees.filter((employee) => employee.active).length;
  const inactiveCount = employees.length - activeCount;
  const pendingLeaveCount = allLeaveRequests.filter(
    (request) => request.status === 'pending'
  ).length;

  const balanceRequests =
    userRole === 'admin' ? allLeaveRequests : approvedAnnualLeaveRequests;

  const selectedLeaveEmployee = employees.find(
    (employee) => employee.id === selectedEmployeeId
  );

  const selectedEmployeeBalance = selectedLeaveEmployee
    ? getAnnualLeaveBalance(
        selectedLeaveEmployee,
        balanceYear,
        balanceRequests,
        leaveBalanceSnapshots
      )
    : { entitled: 0, carryOver: 0, used: 0, remaining: 0 };

  const selectedAdminEmployee = employees.find(
    (employee) => employee.id === adminEmployeeId
  );

  const adminEmployeeBalance = selectedAdminEmployee
    ? getAnnualLeaveBalance(
        selectedAdminEmployee,
        balanceYear,
        allLeaveRequests,
        leaveBalanceSnapshots
      )
    : { entitled: 0, carryOver: 0, used: 0, remaining: 0 };

  function renderBalanceTable(requests: any[], employeeSearch = '') {
    const normalizedSearch = employeeSearch.trim().toLocaleLowerCase('el');
    const visibleEmployees = employees.filter((employee) => {
      const nameMatches = employee.full_name
        .toLocaleLowerCase('el')
        .includes(normalizedSearch);
      const codeMatches = employee.employee_code
        .toLocaleLowerCase('el')
        .includes(normalizedSearch);

      return nameMatches || codeMatches;
    });

    return (
      <div style={{ overflowX: 'auto' }}>
        <table style={leaveBalancesTableStyle}>
          <thead>
            <tr>
              <th style={leaveBalancesCellStyle}>Κωδικός</th>
              <th style={leaveBalancesCellStyle}>Εργαζόμενος</th>

              {balanceYear === 2027 ? (
                <>
                  <th style={leaveBalancesCellStyle}>Νέο δικαίωμα 2027</th>
                  <th style={leaveBalancesCellStyle}>Μεταφορά 2026</th>
                  <th style={leaveBalancesCellStyle}>Ληφθείσες 2027</th>
                </>
              ) : (
                <>
                  <th style={leaveBalancesCellStyle}>Δικαιούμενες</th>
                  <th style={leaveBalancesCellStyle}>Ληφθείσες</th>
                </>
              )}

              <th style={leaveBalancesCellStyle}>Υπόλοιπο</th>
            </tr>
          </thead>

          <tbody>
            {visibleEmployees.map((employee) => {
              const balance = getAnnualLeaveBalance(
                employee,
                balanceYear,
                requests,
                leaveBalanceSnapshots
              );

              return (
                <tr key={employee.id}>
                  <td style={leaveBalancesCellStyle}>
                    {employee.employee_code}
                  </td>
                  <td style={leaveBalancesCellStyle}>
                    {employee.full_name}
                    {!employee.active && ' (Ανενεργός)'}
                  </td>

                  {balanceYear === 2027 ? (
                    <>
                      <td style={leaveBalancesCellStyle}>
                        {balance.entitled} ημέρες
                      </td>
                      <td style={leaveBalancesCellStyle}>
                        {balance.carryOver} ημέρες
                      </td>
                      <td style={leaveBalancesCellStyle}>
                        {balance.used} ημέρες
                      </td>
                    </>
                  ) : (
                    <>
                      <td style={leaveBalancesCellStyle}>
                        {balance.entitled} ημέρες
                      </td>
                      <td style={leaveBalancesCellStyle}>
                        {balance.used} ημέρες
                      </td>
                    </>
                  )}

                  <td
                    style={{
                      ...leaveBalancesCellStyle,
                      fontWeight: 'bold',
                    }}
                  >
                    {balance.remaining} ημέρες
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  function renderSelectedEmployeeBalance(balance: LeaveBalance) {
    return (
      <div style={requestCardStyle}>
        <strong>Υπόλοιπο κανονικής άδειας ({balanceYear})</strong>

        {balanceYear === 2027 ? (
          <>
            <p>Νέο δικαίωμα 2027: {balance.entitled} ημέρες</p>
            <p>Μεταφορά από το 2026: {balance.carryOver} ημέρες</p>
            <p>Ληφθείσες ημέρες 2027: {balance.used}</p>
          </>
        ) : (
          <>
            <p>Δικαιούμενες ημέρες: {balance.entitled}</p>
            <p>Ληφθείσες ημέρες: {balance.used}</p>
          </>
        )}

        <p>
          <strong>Υπόλοιπο: {balance.remaining} ημέρες</strong>
        </p>
      </div>
    );
  }

  function renderApprovedLeaveHistory(requests: any[], employeeSearch = '') {
    const normalizedSearch = employeeSearch.trim().toLocaleLowerCase('el');
    const visibleRequests = requests
      .filter((request) => request.status === 'approved')
      .filter((request) => {
        const name = (request.employee?.full_name || '').toLocaleLowerCase('el');
        const code = (request.employee?.employee_code || '').toLocaleLowerCase('el');
        return name.includes(normalizedSearch) || code.includes(normalizedSearch);
      })
      .sort((a, b) => b.start_date.localeCompare(a.start_date));

    if (visibleRequests.length === 0) {
      return <p>{requests.length === 0
        ? 'Δεν υπάρχουν εγκεκριμένες άδειες.'
        : 'Δεν βρέθηκαν εγκεκριμένες άδειες για αυτή την αναζήτηση.'}</p>;
    }

    return (
      <div style={{ overflowX: 'auto' }}>
        <table style={leaveBalancesTableStyle}>
          <thead>
            <tr>
              <th style={leaveBalancesCellStyle}>Κωδικός</th>
              <th style={leaveBalancesCellStyle}>Εργαζόμενος</th>
              <th style={leaveBalancesCellStyle}>Από</th>
              <th style={leaveBalancesCellStyle}>Έως</th>
              <th style={leaveBalancesCellStyle}>Είδος άδειας</th>
              <th style={leaveBalancesCellStyle}>Ημέρες</th>
            </tr>
          </thead>
          <tbody>
            {visibleRequests.map((request) => (
              <tr key={request.id}>
                <td style={leaveBalancesCellStyle}>{request.employee?.employee_code || '—'}</td>
                <td style={leaveBalancesCellStyle}>{request.employee?.full_name || 'Άγνωστος εργαζόμενος'}</td>
                <td style={leaveBalancesCellStyle}>{formatDateGreek(request.start_date)}</td>
                <td style={leaveBalancesCellStyle}>{formatDateGreek(request.end_date)}</td>
                <td style={leaveBalancesCellStyle}>{leaveLabels[request.leave_type] || request.leave_type}</td>
                <td style={leaveBalancesCellStyle}>{countWorkingDays(request.start_date, request.end_date)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  function renderDriverTabs() {
    const tabs = [
      { id: 'home', label: 'Αρχική' },
      { id: 'balances', label: 'Υπόλοιπα Αδειών' },
      { id: 'new', label: 'Νέα Αίτηση' },
      { id: 'history', label: 'Ιστορικό Αιτήσεων' },
      { id: 'approvedHistory', label: 'Ιστορικό Αδειών' },
    ] as const;

    return (
      <nav style={driverTabsStyle}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setDriverTab(tab.id)}
            style={{
              ...driverTabButtonStyle,
              ...(driverTab === tab.id ? selectedDriverTabStyle : {}),
            }}
          >
            {tab.label}
          </button>
        ))}
      </nav>
    );
  }

  return (
    <div style={pageStyle}>
      <header style={headerStyle}>
        <div>
          <h1 style={{ margin: 0, color: '#166534' }}>GREEN STAFF</h1>
          <p style={{ margin: '5px 0 0', color: '#64748b' }}>
            Σύστημα Διαχείρισης Προσωπικού
          </p>
        </div>

        {loggedIn && (
          <button onClick={handleLogout} style={buttonStyle}>
            Αποσύνδεση
          </button>
        )}
      </header>

      {!loggedIn ? (
        <main style={loginCardStyle}>
          <h2>Σύνδεση</h2>

          <form onSubmit={handleLogin}>
            <label>Email διαχειριστή ή Username οδηγού</label>
            <input
              type="text"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              style={inputStyle}
              placeholder="Email διαχειριστή ή username οδηγού"
            />

            <label>Κωδικός πρόσβασης</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              style={inputStyle}
              placeholder="Ο κωδικός σας"
            />

            <button type="submit" disabled={loading} style={buttonStyle}>
              {loading ? 'Σύνδεση...' : 'ΣΥΝΔΕΣΗ'}
            </button>
          </form>
        </main>
      ) : userRole === 'driver' ? (
        <main style={mainStyle}>
          <section style={driverWelcomeStyle}>
            <h2 style={{ margin: '0 0 6px' }}>GREEN STAFF</h2>
            <p style={{ margin: 0, color: '#64748b' }}>
              Καλώς ήρθες, {userEmail}
            </p>
          </section>

          {renderDriverTabs()}

          {driverTab === 'home' && (
            <section style={cardStyle}>
              <h2>Αρχική</h2>
              <p>
                Από εδώ μπορείς να διαχειριστείς τις αιτήσεις αδειών και να
                ενημερωθείς για τα υπόλοιπα των εργαζομένων.
              </p>

              <div style={driverHomeGridStyle}>
                <button
                  type="button"
                  onClick={() => setDriverTab('balances')}
                  style={driverHomeCardStyle}
                >
                  <span style={driverHomeIconStyle}>01</span>
                  <strong>Υπόλοιπα Αδειών</strong>
                  <span>Προβολή υπολοίπων 2026 και 2027</span>
                </button>

                <button
                  type="button"
                  onClick={() => setDriverTab('new')}
                  style={driverHomeCardStyle}
                >
                  <span style={driverHomeIconStyle}>02</span>
                  <strong>Νέα Αίτηση</strong>
                  <span>Καταχώριση νέας αίτησης άδειας</span>
                </button>

                <button
                  type="button"
                  onClick={() => setDriverTab('history')}
                  style={driverHomeCardStyle}
                >
                  <span style={driverHomeIconStyle}>03</span>
                  <strong>Ιστορικό Αιτήσεων</strong>
                  <span>Έλεγχος κατάστασης προηγούμενων αιτήσεων</span>
                </button>
              </div>
            </section>
          )}

          {driverTab === 'balances' && (
            <section style={cardStyle}>
              <h2>Υπόλοιπα Κανονικής Άδειας</h2>

              <label>Αναζήτηση εργαζομένου</label>
              <input
                type="search"
                value={driverBalanceSearch}
                onChange={(e) => setDriverBalanceSearch(e.target.value)}
                style={inputStyle}
                placeholder="Γράψε όνομα ή κωδικό εργαζομένου..."
              />

              <label>Έτος υπολοίπων</label>
              <select
                value={balanceYear}
                onChange={(e) => setBalanceYear(Number(e.target.value))}
                style={inputStyle}
              >
                <option value={2026}>2026</option>
                <option value={2027}>2027</option>
              </select>

              {snapshotLoadError ? (
                <p style={errorTextStyle}>{snapshotLoadError}</p>
              ) : annualLeaveLoadError ? (
                <p style={errorTextStyle}>{annualLeaveLoadError}</p>
              ) : employees.length === 0 ? (
                <p>Δεν υπάρχουν καταχωρημένοι εργαζόμενοι.</p>
              ) : (
                renderBalanceTable(
                  approvedAnnualLeaveRequests,
                  driverBalanceSearch
                )
              )}

              <button
                type="button"
                onClick={() => {
                  loadEmployees();
                  loadLeaveBalanceSnapshots();
                  loadApprovedAnnualLeaveRequests();
                }}
                style={{ ...buttonStyle, marginTop: '15px' }}
              >
                Ανανέωση υπολοίπων
              </button>
            </section>
          )}

          {driverTab === 'new' && (
            <form onSubmit={handleSubmitLeaveRequest} style={cardStyle}>
              <h2>Νέα αίτηση άδειας</h2>

              <label>Επιλογή εργαζομένου</label>
              <select
                value={selectedEmployeeId}
                onChange={(e) => setSelectedEmployeeId(e.target.value)}
                style={inputStyle}
                required
              >
                <option value="">Επιλέξτε εργαζόμενο</option>
                {employees
                  .filter((employee) => employee.active)
                  .map((employee) => (
                    <option key={employee.id} value={employee.id}>
                      {employee.full_name} ({employee.employee_code})
                    </option>
                  ))}
              </select>

              {selectedLeaveEmployee &&
                renderSelectedEmployeeBalance(selectedEmployeeBalance)}

              <label>Έτος υπολογισμού υπολοίπου</label>
              <select
                value={balanceYear}
                onChange={(e) => setBalanceYear(Number(e.target.value))}
                style={inputStyle}
              >
                <option value={2026}>2026</option>
                <option value={2027}>2027</option>
              </select>

              <label>Είδος άδειας</label>
              <select
                value={leaveType}
                onChange={(e) => setLeaveType(e.target.value)}
                style={inputStyle}
              >
                {Object.entries(leaveLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>

              <label>Ημερομηνία έναρξης</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                style={inputStyle}
                required
              />

              <label>Ημερομηνία λήξης</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                style={inputStyle}
                required
              />

              <label>Αιτιολογία / Παρατηρήσεις</label>
              <textarea
                value={leaveReason}
                onChange={(e) => setLeaveReason(e.target.value)}
                style={inputStyle}
              />

              {leaveMessage && <p>{leaveMessage}</p>}

              <button type="submit" disabled={saving} style={buttonStyle}>
                {saving ? 'Υποβολή...' : 'Υποβολή αίτησης'}
              </button>
            </form>
          )}

          {driverTab === 'history' && (
            <section style={cardStyle}>
              <h2>Ιστορικό αιτήσεων αδειών</h2>

              <label>Αναζήτηση εργαζομένου</label>
              <input
                type="search"
                value={driverHistorySearch}
                onChange={(e) => setDriverHistorySearch(e.target.value)}
                style={inputStyle}
                placeholder="Γράψε όνομα ή κωδικό εργαζομένου..."
              />

              <button
                type="button"
                onClick={loadMyLeaveRequests}
                style={{ ...buttonStyle, marginBottom: '15px' }}
              >
                Ανανέωση ιστορικού
              </button>

              {myLeaveRequests.filter((request) => {
                const normalizedSearch = driverHistorySearch
                  .trim()
                  .toLocaleLowerCase('el');
                const employeeName = (request.employee?.full_name || '')
                  .toLocaleLowerCase('el');
                const employeeCode = (request.employee?.employee_code || '')
                  .toLocaleLowerCase('el');

                return (
                  employeeName.includes(normalizedSearch) ||
                  employeeCode.includes(normalizedSearch)
                );
              }).length === 0 ? (
                <p>
                  {myLeaveRequests.length === 0
                    ? 'Δεν υπάρχουν αιτήσεις άδειας.'
                    : 'Δεν βρέθηκαν αιτήσεις για αυτόν τον εργαζόμενο.'}
                </p>
              ) : (
                myLeaveRequests
                  .filter((request) => {
                    const normalizedSearch = driverHistorySearch.trim().toLocaleLowerCase('el');
                    const employeeName = (request.employee?.full_name || '').toLocaleLowerCase('el');
                    const employeeCode = (request.employee?.employee_code || '').toLocaleLowerCase('el');
                    return employeeName.includes(normalizedSearch) || employeeCode.includes(normalizedSearch);
                  })
                  .sort((a, b) => b.created_at.localeCompare(a.created_at))
                  .map((request) => (
                    <div key={request.id} style={{ ...requestCardStyle, padding: '11px 14px' }}>
                      <strong>{request.employee?.full_name || 'Άγνωστος εργαζόμενος'}</strong>
                      <p style={{ margin: '5px 0' }}>
                        {request.employee?.employee_code || '—'} · {leaveLabels[request.leave_type] || request.leave_type}
                      </p>
                      <p style={{ margin: '5px 0' }}>
                        {formatDateGreek(request.start_date)} — {formatDateGreek(request.end_date)}
                      </p>
                      {request.reason && <p style={{ margin: '5px 0' }}>Αιτιολογία: {request.reason}</p>}
                      <p style={{
                        margin: '7px 0 0',
                        fontWeight: 'bold',
                        color: request.status === 'approved' ? '#166534' : request.status === 'rejected' ? '#b91c1c' : '#92400e'
                      }}>
                        {request.status === 'pending' ? 'Εκκρεμεί' : request.status === 'approved' ? 'Εγκρίθηκε' : 'Απορρίφθηκε'}
                      </p>
                    </div>
                  ))
              )}
            </section>
          )}

          {driverTab === 'approvedHistory' && (
            <section style={cardStyle}>
              <h2>Ιστορικό Αδειών ανά Εργαζόμενο</h2>
              <label>Αναζήτηση εργαζομένου</label>
              <input
                type="search"
                value={approvedHistorySearch}
                onChange={(e) => setApprovedHistorySearch(e.target.value)}
                style={inputStyle}
                placeholder="Γράψε όνομα ή κωδικό εργαζομένου..."
              />
              <button
                type="button"
                onClick={loadApprovedLeaveHistory}
                style={{ ...buttonStyle, marginBottom: '15px' }}
              >
                Ανανέωση ιστορικού
              </button>
              {renderApprovedLeaveHistory(approvedLeaveHistory, approvedHistorySearch)}
            </section>
          )}
        </main>
      ) : (
        <main style={mainStyle}>
          <h2>Πίνακας Διαχείρισης</h2>

          <div style={tabsStyle}>
            <button
              type="button"
              onClick={() => setActiveTab('employees')}
              style={{
                ...buttonStyle,
                background: activeTab === 'employees' ? '#166534' : '#64748b',
              }}
            >
              ΕΡΓΑΖΟΜΕΝΟΙ
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('leaves')}
              style={{
                ...buttonStyle,
                background: activeTab === 'leaves' ? '#166534' : '#64748b',
              }}
            >
              ΑΔΕΙΕΣ
            </button>
          </div>

          <p style={{ color: '#64748b' }}>
            Συνδεδεμένος διαχειριστής: {userEmail}
          </p>

          {activeTab === 'employees' && (
            <>
              <div style={subTabsStyle}>
                <button
                  type="button"
                  onClick={() => setEmployeeSubTab('list')}
                  style={{
                    ...subTabButtonStyle,
                    ...(employeeSubTab === 'list' ? selectedSubTabStyle : {}),
                  }}
                >
                  Στοιχεία Εργαζομένων
                </button>

                <button
                  type="button"
                  onClick={() => setEmployeeSubTab('add')}
                  style={{
                    ...subTabButtonStyle,
                    ...(employeeSubTab === 'add' ? selectedSubTabStyle : {}),
                  }}
                >
                  Προσθήκη Εργαζομένου
                </button>

                <button
                  type="button"
                  onClick={() => setEmployeeSubTab('drivers')}
                  style={{
                    ...subTabButtonStyle,
                    ...(employeeSubTab === 'drivers'
                      ? selectedSubTabStyle
                      : {}),
                  }}
                >
                  Διαχείριση Οδηγών
                </button>
              </div>

              {employeeSubTab === 'list' && (
                <>
                  <section style={statsStyle}>
                    <div style={statCardStyle}>
                      <h3>{employees.length}</h3>
                      <p>Σύνολο εργαζομένων</p>
                    </div>
                    <div style={statCardStyle}>
                      <h3>{activeCount}</h3>
                      <p>Ενεργοί</p>
                    </div>
                    <div style={statCardStyle}>
                      <h3>{inactiveCount}</h3>
                      <p>Ανενεργοί</p>
                    </div>
                  </section>

                  {editingEmployee && (
                    <section style={cardStyle}>
                      <h2>Επεξεργασία Εργαζομένου</h2>

                      <form onSubmit={handleUpdateEmployee}>
                        <label>Κωδικός εργαζομένου</label>
                        <input
                          value={editCode}
                          onChange={(e) => setEditCode(e.target.value)}
                          required
                          style={inputStyle}
                        />

                        <label>Ονοματεπώνυμο</label>
                        <input
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          required
                          style={inputStyle}
                        />

                        <label>Ημερομηνία πρόσληψης</label>
                        <input
                          type="date"
                          value={editHireDate}
                          onChange={(e) => setEditHireDate(e.target.value)}
                          required
                          style={inputStyle}
                        />

                        <label>Προϋπηρεσία σε άλλους εργοδότες (μήνες)</label>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={editPreviousMonths}
                          onChange={(e) =>
                            setEditPreviousMonths(e.target.value)
                          }
                          required
                          style={inputStyle}
                        />

                        <button
                          type="submit"
                          disabled={saving}
                          style={buttonStyle}
                        >
                          {saving ? 'Αποθήκευση...' : 'ΑΠΟΘΗΚΕΥΣΗ ΑΛΛΑΓΩΝ'}
                        </button>

                        <button
                          type="button"
                          onClick={() => setEditingEmployee(null)}
                          style={{
                            ...buttonStyle,
                            background: '#64748b',
                            marginLeft: '10px',
                          }}
                        >
                          ΑΚΥΡΩΣΗ
                        </button>
                      </form>
                    </section>
                  )}

                  <section style={cardStyle}>
                    <h2>Εργαζόμενοι</h2>

                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      style={inputStyle}
                      placeholder="Αναζήτηση με όνομα ή κωδικό..."
                    />

                    <select
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                      style={inputStyle}
                    >
                      <option value="all">Όλοι οι εργαζόμενοι</option>
                      <option value="active">Μόνο ενεργοί</option>
                      <option value="inactive">Μόνο ανενεργοί</option>
                    </select>

                    <button
                      type="button"
                      onClick={loadEmployees}
                      style={{ ...buttonStyle, marginBottom: '15px' }}
                    >
                      Ανανέωση λίστας
                    </button>

                    {filteredEmployees.length === 0 ? (
                      <p>Δεν βρέθηκαν εργαζόμενοι.</p>
                    ) : (
                      <div style={{ overflowX: 'auto' }}>
                        <table style={leaveBalancesTableStyle}>
                          <thead>
                            <tr>
                              <th style={leaveBalancesCellStyle}>Κωδικός</th>
                              <th style={leaveBalancesCellStyle}>
                                Ονοματεπώνυμο
                              </th>
                              <th style={leaveBalancesCellStyle}>Πρόσληψη</th>
                              <th style={leaveBalancesCellStyle}>Κατάσταση</th>
                              <th style={leaveBalancesCellStyle}>Ενέργειες</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredEmployees.map((employee) => (
                              <tr key={employee.id}>
                                <td style={leaveBalancesCellStyle}>
                                  {employee.employee_code}
                                </td>
                                <td style={leaveBalancesCellStyle}>
                                  {employee.full_name}
                                </td>
                                <td style={leaveBalancesCellStyle}>
                                  {formatDateGreek(employee.hire_date)}
                                </td>
                                <td style={leaveBalancesCellStyle}>
                                  {employee.active ? 'Ενεργός' : 'Ανενεργός'}
                                </td>
                                <td style={leaveBalancesCellStyle}>
                                  <div style={actionsStyle}>
                                    <button
                                      type="button"
                                      onClick={() => startEditing(employee)}
                                      style={buttonStyle}
                                    >
                                      Επεξεργασία
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        toggleEmployeeStatus(employee)
                                      }
                                      disabled={saving}
                                      style={{
                                        ...buttonStyle,
                                        background: employee.active
                                          ? '#dc2626'
                                          : '#16a34a',
                                      }}
                                    >
                                      {employee.active
                                        ? 'Απενεργοποίηση'
                                        : 'Ενεργοποίηση'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleDeleteEmployee(employee)
                                      }
                                      disabled={saving}
                                      style={{
                                        ...buttonStyle,
                                        background: '#991b1b',
                                      }}
                                    >
                                      ΔΙΑΓΡΑΦΗ
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </>
              )}

              {employeeSubTab === 'add' && (
                <section style={cardStyle}>
                  <h2>Προσθήκη Εργαζομένου</h2>

                  <form onSubmit={handleAddEmployee}>
                    <label>Κωδικός εργαζομένου</label>
                    <input
                      value={employeeCode}
                      onChange={(e) => setEmployeeCode(e.target.value)}
                      required
                      style={inputStyle}
                      placeholder="π.χ. EMP001"
                    />

                    <label>Ονοματεπώνυμο</label>
                    <input
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      required
                      style={inputStyle}
                      placeholder="Ονοματεπώνυμο εργαζομένου"
                    />

                    <label>Ημερομηνία πρόσληψης</label>
                    <input
                      type="date"
                      value={hireDate}
                      onChange={(e) => setHireDate(e.target.value)}
                      required
                      style={inputStyle}
                    />

                    <label>Προϋπηρεσία σε άλλους εργοδότες (μήνες)</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={previousMonths}
                      onChange={(e) => setPreviousMonths(e.target.value)}
                      required
                      style={inputStyle}
                    />

                    <button
                      type="submit"
                      disabled={saving}
                      style={buttonStyle}
                    >
                      {saving ? 'Αποθήκευση...' : 'ΠΡΟΣΘΗΚΗ ΕΡΓΑΖΟΜΕΝΟΥ'}
                    </button>
                  </form>
                </section>
              )}

              {employeeSubTab === 'drivers' && (
                <section style={cardStyle}>
                  <h2>Διαχείριση Οδηγών</h2>

                  <form onSubmit={handleAddDriver}>
                    <label>Ονοματεπώνυμο οδηγού</label>
                    <input
                      value={driverName}
                      onChange={(e) => setDriverName(e.target.value)}
                      required
                      style={inputStyle}
                      placeholder="Ονοματεπώνυμο"
                    />

                    <label>Username οδηγού</label>
                    <input
                      type="text"
                      value={driverUsername}
                      onChange={(e) => setDriverUsername(e.target.value)}
                      required
                      pattern="[a-zA-Z0-9]+"
                      title="Μόνο λατινικοί χαρακτήρες και αριθμοί"
                      style={inputStyle}
                      placeholder="π.χ. nikos01"
                    />

                    <label>Κωδικός πρόσβασης</label>
                    <input
                      type="password"
                      value={driverPassword}
                      onChange={(e) => setDriverPassword(e.target.value)}
                      required
                      minLength={8}
                      style={inputStyle}
                      placeholder="Τουλάχιστον 8 χαρακτήρες"
                    />

                    <button
                      type="submit"
                      disabled={saving}
                      style={buttonStyle}
                    >
                      {saving ? 'Δημιουργία...' : 'ΠΡΟΣΘΗΚΗ ΟΔΗΓΟΥ'}
                    </button>
                  </form>

                  <h3>Υπάρχοντες οδηγοί</h3>

                  {drivers.length === 0 ? (
                    <p>Δεν υπάρχουν ακόμη οδηγοί.</p>
                  ) : (
                    <div>
                      {drivers.map((driver) => (
                        <div key={driver.id} style={driverRowStyle}>
                          <div>
                            <strong>{driver.full_name}</strong>
                            <p style={{ margin: '5px 0' }}>
                              Κατάσταση:{' '}
                              {driver.active ? 'Ενεργός' : 'Ανενεργός'}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => toggleDriverStatus(driver)}
                            style={{
                              ...buttonStyle,
                              background: driver.active
                                ? '#dc2626'
                                : '#16a34a',
                            }}
                          >
                            {driver.active
                              ? 'Απενεργοποίηση'
                              : 'Ενεργοποίηση'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={loadDrivers}
                    disabled={saving}
                    style={buttonStyle}
                  >
                    Ανανέωση λίστας οδηγών
                  </button>
                </section>
              )}
            </>
          )}

          {activeTab === 'leaves' && (
            <>
              <div style={subTabsStyle}>
                <button
                  type="button"
                  onClick={() => setLeaveSubTab('new')}
                  style={{
                    ...subTabButtonStyle,
                    ...(leaveSubTab === 'new' ? selectedSubTabStyle : {}),
                  }}
                >
                  Νέα Αίτηση
                </button>

                <button
                  type="button"
                  onClick={() => setLeaveSubTab('pending')}
                  style={{
                    ...subTabButtonStyle,
                    ...(leaveSubTab === 'pending' ? selectedSubTabStyle : {}),
                  }}
                >
                  Εκκρεμείς Αιτήσεις{' '}
                  <span
                    style={{
                      display: 'inline-block',
                      minWidth: '22px',
                      padding: '2px 7px',
                      marginLeft: '5px',
                      borderRadius: '12px',
                      background: pendingLeaveCount > 0 ? '#dc2626' : '#64748b',
                      color: '#ffffff',
                      fontWeight: 'bold',
                    }}
                  >
                    {pendingLeaveCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setLeaveSubTab('requests')}
                  style={{
                    ...subTabButtonStyle,
                    ...(leaveSubTab === 'requests'
                      ? selectedSubTabStyle
                      : {}),
                  }}
                >
                  Αιτήσεις Αδειών
                </button>

                <button
                  type="button"
                  onClick={() => setLeaveSubTab('history')}
                  style={{
                    ...subTabButtonStyle,
                    ...(leaveSubTab === 'history'
                      ? selectedSubTabStyle
                      : {}),
                  }}
                >
                  Ιστορικό Αδειών
                </button>

                <button
                  type="button"
                  onClick={() => setLeaveSubTab('balances')}
                  style={{
                    ...subTabButtonStyle,
                    ...(leaveSubTab === 'balances'
                      ? selectedSubTabStyle
                      : {}),
                  }}
                >
                  Υπόλοιπα Αδειών
                </button>
              </div>

              {leaveSubTab === 'new' && (
                <section style={cardStyle}>
                  <h2>Νέα αίτηση άδειας</h2>

                  <form onSubmit={handleAdminSubmitLeaveRequest}>
                    <label>Επιλογή εργαζομένου</label>
                    <select
                      value={adminEmployeeId}
                      onChange={(e) => setAdminEmployeeId(e.target.value)}
                      required
                      style={inputStyle}
                    >
                      <option value="">Επιλέξτε εργαζόμενο</option>
                      {employees
                        .filter((employee) => employee.active)
                        .map((employee) => (
                          <option key={employee.id} value={employee.id}>
                            {employee.full_name} ({employee.employee_code})
                          </option>
                        ))}
                    </select>

                    {selectedAdminEmployee &&
                      renderSelectedEmployeeBalance(adminEmployeeBalance)}

                    <label>Έτος υπολογισμού υπολοίπου</label>
                    <select
                      value={balanceYear}
                      onChange={(e) => setBalanceYear(Number(e.target.value))}
                      style={inputStyle}
                    >
                      <option value={2026}>2026</option>
                      <option value={2027}>2027</option>
                    </select>

                    <label>Είδος άδειας</label>
                    <select
                      value={adminLeaveType}
                      onChange={(e) => setAdminLeaveType(e.target.value)}
                      style={inputStyle}
                    >
                      {Object.entries(leaveLabels).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>

                    <label>Ημερομηνία έναρξης</label>
                    <input
                      type="date"
                      value={adminStartDate}
                      onChange={(e) => setAdminStartDate(e.target.value)}
                      required
                      style={inputStyle}
                    />

                    <label>Ημερομηνία λήξης</label>
                    <input
                      type="date"
                      value={adminEndDate}
                      onChange={(e) => setAdminEndDate(e.target.value)}
                      required
                      style={inputStyle}
                    />

                    <label>Αιτιολογία / Παρατηρήσεις</label>
                    <textarea
                      value={adminLeaveReason}
                      onChange={(e) => setAdminLeaveReason(e.target.value)}
                      style={inputStyle}
                    />

                    <p>{adminLeaveMessage}</p>

                    <button type="submit" style={buttonStyle}>
                      ΔΗΜΙΟΥΡΓΙΑ ΑΙΤΗΣΗΣ
                    </button>
                  </form>
                </section>
              )}

              {leaveSubTab === 'pending' && (
                <section style={cardStyle}>
                  <h2>Εκκρεμείς Αιτήσεις ({pendingLeaveCount})</h2>
                  <p>Εμφανίζονται μόνο οι αιτήσεις που περιμένουν έγκριση ή απόρριψη.</p>

                  <button
                    type="button"
                    onClick={loadAllLeaveRequests}
                    style={{ ...buttonStyle, marginBottom: '15px' }}
                  >
                    Ανανέωση εκκρεμών αιτήσεων
                  </button>

                  {allLeaveRequests.filter(
                    (request) => request.status === 'pending'
                  ).length === 0 ? (
                    <p>Δεν υπάρχουν εκκρεμείς αιτήσεις.</p>
                  ) : (
                    <div>
                      {allLeaveRequests
                        .filter((request) => request.status === 'pending')
                        .map((request) => (
                          <div key={request.id} style={requestCardStyle}>
                            <strong>
                              {request.employee?.full_name ||
                                'Άγνωστος εργαζόμενος'}
                            </strong>

                            <p>
                              Κωδικός:{' '}
                              {request.employee?.employee_code || '—'}
                            </p>
                            <p>
                              Υποβλήθηκε από:{' '}
                              {request.submitter?.full_name || '—'}
                            </p>
                            <p>
                              Τύπος άδειας:{' '}
                              {leaveLabels[request.leave_type] ||
                                request.leave_type}
                            </p>
                            <p>
                              Από: {formatDateGreek(request.start_date)} — Έως:{' '}
                              {formatDateGreek(request.end_date)}
                            </p>
                            <p>
                              Εργάσιμες ημέρες:{' '}
                              {countWorkingDays(request.start_date, request.end_date)}
                            </p>
                            {request.reason && (
                              <p>Αιτιολογία: {request.reason}</p>
                            )}

                            <div style={actionsStyle}>
                              <button
                                type="button"
                                onClick={() =>
                                  handleReviewLeaveRequest(request.id, 'approved')
                                }
                                style={{
                                  ...buttonStyle,
                                  background: '#16a34a',
                                }}
                              >
                                Έγκριση
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleReviewLeaveRequest(request.id, 'rejected')
                                }
                                style={{
                                  ...buttonStyle,
                                  background: '#dc2626',
                                }}
                              >
                                Απόρριψη
                              </button>
                            </div>
                            <div style={{ ...actionsStyle, marginTop: '10px' }}>
                              <button
                                type="button"
                                onClick={() => handleDeleteLeaveRequest(request)}
                                style={{ ...buttonStyle, background: '#b91c1c' }}
                              >
                                Διαγραφή αίτησης
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </section>
              )}

              {leaveSubTab === 'requests' && (
                <section style={cardStyle}>
                  <h2>Αιτήσεις Αδειών</h2>

                  <label>Προβολή αιτήσεων για εργαζόμενο</label>
                  <select
                    value={requestsEmployeeFilter}
                    onChange={(e) =>
                      setRequestsEmployeeFilter(e.target.value)
                    }
                    style={inputStyle}
                  >
                    <option value="all">Όλοι οι εργαζόμενοι</option>
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.full_name} ({employee.employee_code})
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={loadAllLeaveRequests}
                    style={{ ...buttonStyle, marginBottom: '15px' }}
                  >
                    Ανανέωση αιτήσεων
                  </button>

                  {allLeaveRequests.filter(
                    (request) =>
                      requestsEmployeeFilter === 'all' ||
                      request.employee_id === requestsEmployeeFilter
                  ).length === 0 ? (
                    <p>Δεν υπάρχουν αιτήσεις για την επιλογή αυτή.</p>
                  ) : (
                    <div>
                      {allLeaveRequests
                        .filter(
                          (request) =>
                            requestsEmployeeFilter === 'all' ||
                            request.employee_id === requestsEmployeeFilter
                        )
                        .map((request) => (
                          <div key={request.id} style={requestCardStyle}>
                            <strong>
                              {request.employee?.full_name ||
                                'Άγνωστος εργαζόμενος'}
                            </strong>

                            <p>
                              Κωδικός:{' '}
                              {request.employee?.employee_code || '—'}
                            </p>
                            <p>
                              Υποβλήθηκε από:{' '}
                              {request.submitter?.full_name || '—'}
                            </p>
                            <p>
                              Τύπος άδειας:{' '}
                              {leaveLabels[request.leave_type] ||
                                request.leave_type}
                            </p>
                            <p>
                              Από: {formatDateGreek(request.start_date)} — Έως:{' '}
                              {formatDateGreek(request.end_date)}
                            </p>
                            <p>Αιτιολογία: {request.reason || '—'}</p>
                            <p>
                              Κατάσταση:{' '}
                              {request.status === 'pending'
                                ? 'Εκκρεμεί'
                                : request.status === 'approved'
                                ? 'Εγκρίθηκε'
                                : 'Απορρίφθηκε'}
                            </p>

                            {request.admin_note && (
                              <p>
                                Σημείωση διαχειριστή: {request.admin_note}
                              </p>
                            )}

                            {request.status === 'pending' && (
                              <div style={actionsStyle}>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleReviewLeaveRequest(
                                      request.id,
                                      'approved'
                                    )
                                  }
                                  style={{
                                    ...buttonStyle,
                                    background: '#16a34a',
                                  }}
                                >
                                  Έγκριση
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleReviewLeaveRequest(
                                      request.id,
                                      'rejected'
                                    )
                                  }
                                  style={{
                                    ...buttonStyle,
                                    background: '#dc2626',
                                  }}
                                >
                                  Απόρριψη
                                </button>
                              </div>
                            )}
                            <div style={{ ...actionsStyle, marginTop: '10px' }}>
                              <button
                                type="button"
                                onClick={() => handleDeleteLeaveRequest(request)}
                                style={{ ...buttonStyle, background: '#b91c1c' }}
                              >
                                Διαγραφή αίτησης
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </section>
              )}

              {leaveSubTab === 'history' && (
                <section style={cardStyle}>
                  <h2>Ιστορικό Αδειών ανά Εργαζόμενο</h2>
                  <label>Αναζήτηση εργαζομένου</label>
                  <input
                    type="search"
                    value={approvedHistorySearch}
                    onChange={(e) => setApprovedHistorySearch(e.target.value)}
                    style={inputStyle}
                    placeholder="Γράψε όνομα ή κωδικό εργαζομένου..."
                  />
                  <button
                    type="button"
                    onClick={loadAllLeaveRequests}
                    style={{ ...buttonStyle, marginBottom: '15px' }}
                  >
                    Ανανέωση ιστορικού
                  </button>
                  {renderApprovedLeaveHistory(allLeaveRequests, approvedHistorySearch)}
                </section>
              )}

              {leaveSubTab === 'balances' && (
                <section style={cardStyle}>
                  <h2>Υπόλοιπα Κανονικής Άδειας</h2>

                  <label>Αναζήτηση εργαζομένου</label>
                  <input
                    type="search"
                    value={adminBalanceSearch}
                    onChange={(e) => setAdminBalanceSearch(e.target.value)}
                    style={inputStyle}
                    placeholder="Γράψε όνομα ή κωδικό εργαζομένου..."
                  />

                  <label>Έτος υπολοίπων</label>
                  <select
                    value={balanceYear}
                    onChange={(e) => setBalanceYear(Number(e.target.value))}
                    style={inputStyle}
                  >
                    <option value={2026}>2026</option>
                    <option value={2027}>2027</option>
                  </select>

                  <p>
                    {balanceYear === 2026
                      ? 'Τα υπόλοιπα ξεκινούν από τα στοιχεία του Excel έως 30/11/2026 και αφαιρούνται οι εγκεκριμένες άδειες του Δεκεμβρίου.'
                      : 'Το δικαίωμα του 2027 εμφανίζεται χωριστά από τη μεταφορά του θετικού υπολοίπου του 2026. Αφαιρούνται οι εγκεκριμένες άδειες του 2027.'}
                  </p>

                  {snapshotLoadError && (
                    <p style={errorTextStyle}>{snapshotLoadError}</p>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      loadAllLeaveRequests();
                      loadLeaveBalanceSnapshots();
                    }}
                    style={{ ...buttonStyle, marginBottom: '15px' }}
                  >
                    Ανανέωση στοιχείων
                  </button>

                  {employees.length === 0 ? (
                    <p>Δεν υπάρχουν καταχωρημένοι εργαζόμενοι.</p>
                  ) : (
                    renderBalanceTable(
                      allLeaveRequests,
                      adminBalanceSearch
                    )
                  )}
                </section>
              )}
            </>
          )}
        </main>
      )}

      {message && <p style={messageStyle}>{message}</p>}
    </div>
  );
}

const pageStyle = {
  minHeight: '100vh',
  background: '#f1f5f9',
  fontFamily: 'Arial, sans-serif',
  padding: '20px',
  boxSizing: 'border-box' as const,
};

const headerStyle = {
  maxWidth: '1100px',
  margin: '0 auto 25px',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  flexWrap: 'wrap' as const,
  gap: '15px',
};

const mainStyle = {
  maxWidth: '1100px',
  margin: '0 auto',
};

const loginCardStyle = {
  background: 'white',
  padding: '30px',
  borderRadius: '12px',
  width: '100%',
  maxWidth: '400px',
  margin: '40px auto',
  boxSizing: 'border-box' as const,
};

const cardStyle = {
  background: 'white',
  padding: '25px',
  borderRadius: '12px',
  marginBottom: '25px',
  boxShadow: '0 2px 10px rgba(0,0,0,0.05)',
};

const driverWelcomeStyle = {
  background: 'white',
  padding: '22px 25px',
  borderRadius: '12px',
  marginBottom: '18px',
  boxShadow: '0 2px 10px rgba(0,0,0,0.05)',
};

const driverTabsStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
  gap: '10px',
  marginBottom: '22px',
};

const driverTabButtonStyle = {
  padding: '15px 12px',
  background: 'white',
  color: '#334155',
  border: '1px solid #cbd5e1',
  borderRadius: '9px',
  cursor: 'pointer',
  fontWeight: 'bold' as const,
  minHeight: '54px',
};

const selectedDriverTabStyle = {
  background: '#166534',
  color: 'white',
  border: '1px solid #166534',
};

const driverHomeGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
  gap: '15px',
  marginTop: '22px',
};

const driverHomeCardStyle = {
  display: 'flex',
  flexDirection: 'column' as const,
  alignItems: 'flex-start',
  gap: '10px',
  padding: '20px',
  background: '#f8fafc',
  border: '1px solid #cbd5e1',
  borderRadius: '10px',
  color: '#334155',
  cursor: 'pointer',
  textAlign: 'left' as const,
  minHeight: '145px',
};

const driverHomeIconStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '34px',
  height: '34px',
  borderRadius: '8px',
  background: '#dcfce7',
  color: '#166534',
  fontWeight: 'bold' as const,
};

const statsStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
  gap: '15px',
  margin: '25px 0',
};

const statCardStyle = {
  background: 'white',
  padding: '15px',
  borderRadius: '10px',
  textAlign: 'center' as const,
};

const inputStyle = {
  width: '100%',
  padding: '12px',
  marginTop: '8px',
  marginBottom: '18px',
  border: '1px solid #cbd5e1',
  borderRadius: '6px',
  boxSizing: 'border-box' as const,
};

const buttonStyle = {
  padding: '13px 18px',
  background: '#166534',
  color: 'white',
  border: 'none',
  borderRadius: '6px',
  cursor: 'pointer',
  fontWeight: 'bold' as const,
};

const tabsStyle = {
  display: 'flex',
  gap: '10px',
  margin: '20px 0',
  flexWrap: 'wrap' as const,
};

const subTabsStyle = {
  display: 'flex',
  gap: '8px',
  margin: '15px 0 25px',
  flexWrap: 'wrap' as const,
};

const subTabButtonStyle = {
  padding: '11px 15px',
  background: '#e2e8f0',
  color: '#334155',
  border: '1px solid #cbd5e1',
  borderRadius: '7px',
  cursor: 'pointer',
  fontWeight: 'bold' as const,
};

const selectedSubTabStyle = {
  background: '#dcfce7',
  color: '#166534',
  border: '1px solid #166534',
};

const requestCardStyle = {
  border: '1px solid #ddd',
  padding: '14px',
  marginBottom: '12px',
  borderRadius: '8px',
  background: '#fff',
};

const driverRowStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '10px',
  flexWrap: 'wrap' as const,
  padding: '12px',
  borderBottom: '1px solid #e2e8f0',
};

const actionsStyle = {
  display: 'flex',
  flexDirection: 'row' as const,
  gap: '8px',
  alignItems: 'center',
  flexWrap: 'wrap' as const,
};

const leaveBalancesTableStyle = {
  width: '100%',
  borderCollapse: 'collapse' as const,
  textAlign: 'left' as const,
};

const leaveBalancesCellStyle = {
  padding: '12px',
  borderBottom: '1px solid #e2e8f0',
  whiteSpace: 'nowrap' as const,
};

const messageStyle = {
  maxWidth: '1100px',
  margin: '15px auto',
  color: '#b91c1c',
  background: 'white',
  padding: '12px',
  borderRadius: '6px',
};

const errorTextStyle = {
  color: '#b91c1c',
  background: '#fef2f2',
  border: '1px solid #fecaca',
  borderRadius: '6px',
  padding: '12px',
};

export default App;
